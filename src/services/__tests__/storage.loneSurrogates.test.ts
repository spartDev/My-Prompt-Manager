import { beforeEach, describe, expect, it } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { asChromeStoresIt } from '../../test/helpers/chrome-stored-text';
import { storeAsChrome } from '../../test/helpers/store-as-chrome';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { storedSize } from '../../utils/storageQuota';
import type { PromptPack } from '../../welcome/types';
import { StorageManager } from '../storage';

/**
 * A lone surrogate (half of a pair, alone) in the text of a Prompt or in a Category name, by every route
 * into the Library (My-Prompt-Manager-imoy). Chrome stores it as U+FFFD (tests/e2e/storage/
 * lone-surrogate.spec.ts) and Admission writes it so first: what a route returns is what the Library gives
 * back, storedSize counts the bytes stored, and two names Chrome stores alike are one name. The storage
 * fake keeps a lone surrogate as it is given: here it stores every write as Chrome does (storeAsChrome).
 */

// A lone high half, a lone low half, a pair (an emoji), one split by U+200B, a high half at the end
const TITLE = 'Report \uD800 \uDC00 \uD83D\uDE00 \uD83D\u200B\uDE00 \uDBFF';
const TITLE_STORED = 'Report \uFFFD \uFFFD \u{1F600} \u{1F600} \uFFFD';
const CONTENT = ' a\uD800b\n\uDFFF ';
const CONTENT_STORED = ' a\uFFFDb\n\uFFFD ';
const NAME = 'Work\uD800';
const NAME_STORED = 'Work\uFFFD';

const TEAL = '#0F766E';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: NAME_STORED, color: TEAL };
const notes: Category = { id: 'notes', name: 'Notes', color: TEAL };

const library = StorageManager.getInstance.bind(StorageManager);
const storedCategories = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];
const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

beforeEach(() => {
  storeAsChrome();
});

describe('a Prompt with a lone surrogate: each route returns what the Library gives back', () => {
  const admitted = { title: TITLE_STORED, content: CONTENT_STORED, category: NAME_STORED };

  it.each<{ route: string; write: () => Promise<Prompt[]> }>([
    {
      route: 'the editor, a new Prompt (savePrompt)',
      write: async () => [await library().savePrompt({ title: TITLE, content: CONTENT, category: NAME })]
    },
    {
      route: 'the editor, an edit (updatePrompt)',
      write: async () => {
        await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'p1', title: 'Before', content: 'Before' })] });
        return [await library().updatePrompt('p1', { title: TITLE, content: CONTENT, category: NAME })];
      }
    },
    {
      route: 'a Backup (importPrompts)',
      write: async () => {
        const restored: Prompt[] = [];
        await library().importPrompts([buildPrompt({ id: 'p1', title: TITLE, content: CONTENT, category: NAME })], {
          imported: (prompt) => { restored.push(prompt); },
          refused: () => undefined
        });
        return restored;
      }
    }
  ])('$route', async ({ write }) => {
    await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [] });

    const returned = await write();

    expect(returned).toEqual([expect.objectContaining(admitted)]);
    expect(await library().getPrompts()).toEqual(returned);
    // The bytes the quota counted for it are those of the Prompt stored
    expect(storedSize(returned)).toBe(storedSize(await storedPrompts()));
    expect(await storedCategories()).toEqual([uncategorized, work]);
  });

  it('a Pack (addPacks), added twice: its Prompt in the Category of its name, once', async () => {
    const pack: PromptPack = {
      id: 'work',
      name: NAME,
      color: TEAL,
      defaultSelected: true,
      prompts: [{ title: TITLE, content: CONTENT }]
    };
    await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [] });

    expect(await library().addPacks([pack])).toMatchObject({ added: 1, skipped: 0 });
    expect(await library().addPacks([pack])).toMatchObject({ added: 0, skipped: 1 });

    expect(await storedPrompts()).toEqual([expect.objectContaining(admitted)]);
    expect(await storedCategories()).toEqual([uncategorized, work]);
  });
});

describe('a Category name with a lone surrogate, typed or pasted', () => {
  it('saveCategory returns the name as the Library gives it back', async () => {
    await chrome.storage.local.set({ categories: [uncategorized] });

    const created = await library().saveCategory({ name: NAME, color: TEAL });

    expect(created.name).toBe(NAME_STORED);
    expect(await library().getCategories()).toEqual([uncategorized, created]);
  });

  it.each([NAME, 'Work\uDC00', 'work\uDBFF', ' Work\u200B\uD800 '])('saveCategory refuses %j when the Library holds the name Chrome stores for it, ignoring case', async (name) => {
    await chrome.storage.local.set({ categories: [uncategorized, work] });

    await expect(library().saveCategory({ name, color: TEAL })).rejects.toThrow(
      `Category with name "${asChromeStoresIt(name.replace('\u200B', '')).trim()}" already exists`
    );

    expect(await storedCategories()).toEqual([uncategorized, work]);
  });

  it('updateCategory refuses to rename a Category into a name that, once stored, another holds', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, work, notes] });

    await expect(library().updateCategory('notes', { name: NAME })).rejects.toThrow(`Category with name "${NAME_STORED}" already exists`);

    expect(await storedCategories()).toEqual([uncategorized, work, notes]);
  });

  it('updateCategory renames a Category, and its Prompts with it, under the name it returns', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, notes], prompts: [buildPrompt({ id: 'p1', category: 'Notes' })] });

    const renamed = await library().updateCategory('notes', { name: NAME });

    expect(renamed).toEqual({ ...notes, name: NAME_STORED });
    expect(await storedCategories()).toEqual([uncategorized, renamed]);
    expect((await storedPrompts()).map(({ category }) => category)).toEqual([NAME_STORED]);
  });

  it('importCategory returns the name as the Library gives it back', async () => {
    await chrome.storage.local.set({ categories: [uncategorized] });

    const restored = await library().importCategory({ id: 'work', name: NAME, color: TEAL });

    expect(restored).toEqual(work);
    expect(await storedCategories()).toEqual([uncategorized, work]);
  });
});
