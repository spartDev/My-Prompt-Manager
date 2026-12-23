import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt } from '../../types';
import { PROMPT_LIMITS } from '../promptAdmission';
import { StorageManager } from '../storage';

const FIXED_TIME = new Date('2025-01-01T00:00:00Z');
describe('StorageManager', () => {
  let storageManager: StorageManager;

  /** Restores a Backup of one Prompt, as SettingsView restores a Backup (importPrompts) */
  const restoreOne = (prompt: Prompt): Promise<void> =>
    storageManager.importPrompts([prompt], { imported: () => undefined, refused: () => undefined });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_TIME);
    storageManager = StorageManager.getInstance();

    // Initialize storage with default data using the real chrome.storage API
    await chrome.storage.local.set({
      prompts: [],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Prompt Operations', () => {
    it('should save a new prompt', async () => {
      const promptData = {
        title: 'Test Prompt',
        content: 'Test content',
        category: DEFAULT_CATEGORY
      };

      const savedPrompt = await storageManager.savePrompt(promptData);

      expect(savedPrompt).toMatchObject(promptData);
      expect(savedPrompt.id).toBeDefined();
      expect(savedPrompt.createdAt).toBeDefined();
      expect(savedPrompt.updatedAt).toBeDefined();
      expect(savedPrompt.usageCount).toBe(0);
      // An unused prompt was last used when it was created (the same value every read gives it)
      expect(savedPrompt.lastUsedAt).toBe(savedPrompt.createdAt);

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('prompts');
      const prompts = result.prompts as Prompt[];
      expect(prompts).toContainEqual(savedPrompt);
    });

    it('should get all prompts', async () => {
      const prompt1 = buildPrompt({
        id: '1',
        title: 'Prompt 1',
        content: 'Content 1'
      });
      await chrome.storage.local.set({ prompts: [prompt1] });

      const prompts = await storageManager.getPrompts();

      expect(prompts).toEqual([prompt1]);
    });

    it('should read a legacy prompt without writing, backfilling its usage fields in memory only', async () => {
      const legacy = {
        id: 'legacy',
        title: 'Legacy',
        content: 'Content',
        category: DEFAULT_CATEGORY,
        createdAt: 1000,
        updatedAt: 2000
      };
      await chrome.storage.local.set({ prompts: [legacy] });
      vi.mocked(chrome.storage.local.set).mockClear();

      const prompts = await storageManager.getPrompts();

      expect(prompts[0]).toMatchObject({ id: 'legacy', usageCount: 0, lastUsedAt: 1000 });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect((await chrome.storage.local.get('prompts')).prompts).toEqual([legacy]);
    });

    it('should update an existing prompt', async () => {
      const originalPrompt = buildPrompt({
        id: '1',
        title: 'Original Title',
        content: 'Original Content',
        createdAt: FIXED_TIME.getTime() - 2000,
        updatedAt: FIXED_TIME.getTime() - 2000,
        lastUsedAt: FIXED_TIME.getTime() - 2000
      });
      await chrome.storage.local.set({ prompts: [originalPrompt] });

      const updates = { title: 'Updated Title', content: 'Updated Content' };
      const updatedPrompt = await storageManager.updatePrompt('1', updates);

      expect(updatedPrompt.title).toBe('Updated Title');
      expect(updatedPrompt.content).toBe('Updated Content');
      expect(updatedPrompt.updatedAt).toBeGreaterThan(originalPrompt.updatedAt);

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('prompts');
      const prompts = result.prompts as Prompt[];
      expect(prompts[0]).toEqual(updatedPrompt);
    });

    it('should throw error when updating non-existent prompt', async () => {
      await chrome.storage.local.set({ prompts: [] });

      await expect(storageManager.updatePrompt('nonexistent', { title: 'New Title' }))
        .rejects.toThrow('Prompt with id nonexistent not found');
    });

    it('should delete a prompt', async () => {
      const prompt = buildPrompt({
        id: '1',
        title: 'To Delete',
        content: 'Content'
      });
      await chrome.storage.local.set({ prompts: [prompt] });

      await storageManager.deletePrompt('1');

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('prompts');
      const prompts = result.prompts as Prompt[];
      expect(prompts).toEqual([]);
    });

    it('should throw error when deleting non-existent prompt', async () => {
      await chrome.storage.local.set({ prompts: [] });

      await expect(storageManager.deletePrompt('nonexistent'))
        .rejects.toThrow('Prompt with id nonexistent not found');
    });

    it('should increment usage count and update lastUsedAt', async () => {
      const initialLastUsed = FIXED_TIME.getTime() - 5000;
      const prompt = buildPrompt({ id: 'usage-test', createdAt: initialLastUsed - 1000, usageCount: 2, lastUsedAt: initialLastUsed });
      await chrome.storage.local.set({ prompts: [prompt] });

      const updatedPrompt = await storageManager.incrementUsageCount('usage-test');

      expect(updatedPrompt.usageCount).toBe(3);
      expect(updatedPrompt.lastUsedAt).toBeGreaterThanOrEqual(initialLastUsed);

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('prompts');
      const prompts = result.prompts as Prompt[];
      expect(prompts[0].usageCount).toBe(3);
      expect(prompts[0].lastUsedAt).toBe(updatedPrompt.lastUsedAt);
    });

    it('should pin and unpin a prompt without changing updatedAt', async () => {
      const originalUpdatedAt = FIXED_TIME.getTime() - 60_000;
      await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'pin-test', updatedAt: originalUpdatedAt })] });
      vi.setSystemTime(FIXED_TIME.getTime() + 60_000);

      const pinned = await storageManager.togglePinned('pin-test');
      expect(pinned.pinned).toBe(true);
      expect(pinned.updatedAt).toBe(originalUpdatedAt);

      let stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored[0].pinned).toBe(true);
      expect(stored[0].updatedAt).toBe(originalUpdatedAt);

      const unpinned = await storageManager.togglePinned('pin-test');
      expect(unpinned.pinned).toBe(false);
      stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored[0].pinned).toBe(false);
      expect(stored[0].updatedAt).toBe(originalUpdatedAt);
    });

    it('should leave a prompt unpinned after two concurrent toggles', async () => {
      await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'pin-test' })] });

      await Promise.all([
        storageManager.togglePinned('pin-test'),
        storageManager.togglePinned('pin-test')
      ]);

      const stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored[0].pinned).toBe(false);
    });

    it('should reject toggling the pin of an unknown prompt', async () => {
      await expect(storageManager.togglePinned('missing')).rejects.toThrow();
    });
  });

  describe('Library size', () => {
    const library = (count: number, content: string) =>
      Array.from({ length: count }, (_, i) => buildPrompt({ id: `long-${String(i)}`, title: `Long ${String(i)}`, content }));
    const onePrompt = { title: 'One more', content: 'Résume la transcription.', category: DEFAULT_CATEGORY };

    it('takes one more Prompt when 220 Prompts of 19,000 ASCII characters store 4.2 MB, under the 8 MB cap', async () => {
      await chrome.storage.local.set({ prompts: library(220, 'x'.repeat(19_000)) });

      await expect(storageManager.savePrompt(onePrompt)).resolves.toMatchObject({ title: 'One more' });
      expect(await storageManager.getPrompts()).toHaveLength(221);
    });

    it('refuses a Prompt that takes a Library of Chinese text, 3 bytes per character, past the 8 MB cap', async () => {
      const chinese = '中'.repeat(19_000);
      await chrome.storage.local.set({ prompts: library(139, chinese) });

      await expect(storageManager.savePrompt({ ...onePrompt, content: chinese })).rejects.toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Storage quota exceeded. Please delete old prompts to free up space.'
      });
      expect(await storageManager.getPrompts()).toHaveLength(139);
    });

    it('refuses to import a Prompt that takes the Library past the 8 MB cap', async () => {
      const chinese = '中'.repeat(19_000);
      await chrome.storage.local.set({ prompts: library(139, chinese) });

      await expect(restoreOne(buildPrompt({ id: 'imported', content: chinese }))).rejects.toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Storage quota exceeded. Please delete old prompts to free up space.'
      });
      expect(await storageManager.getPrompts()).toHaveLength(139);
    });

    describe('with a Prompt that grows in a Library just under the 8 MB cap', () => {
      const chinese = '中'.repeat(19_000);

      beforeEach(async () => {
        await chrome.storage.local.set({ prompts: [...library(139, chinese), buildPrompt({ id: 'short', content: 'x' })] });
      });

      it('refuses the edit that takes the Library past the cap', async () => {
        await expect(storageManager.updatePrompt('short', { content: chinese })).rejects.toMatchObject({ type: 'STORAGE_QUOTA_EXCEEDED' });
        expect((await storageManager.getPrompts()).find(p => p.id === 'short')?.content).toBe('x');
      });

      it('refuses the import that replaces it and takes the Library past the cap', async () => {
        await expect(restoreOne(buildPrompt({ id: 'short', content: chinese }))).rejects.toMatchObject({ type: 'STORAGE_QUOTA_EXCEEDED' });
        expect((await storageManager.getPrompts()).find(p => p.id === 'short')?.content).toBe('x');
      });

      it('takes an edit that shrinks a Prompt of a Library already past the cap', async () => {
        await chrome.storage.local.set({ prompts: library(141, chinese) });

        await expect(storageManager.updatePrompt('long-0', { content: 'Shorter' })).resolves.toMatchObject({ content: 'Shorter' });
      });
    });

    // The restore measures the Library once (My-Prompt-Manager-2vxm: src/services/__tests__/storage.restore.test.ts
    // counts it, so this test guards no cost); each Prompt still writes the whole Library, which the
    // storage fake copies at each read and write: 0.24 to 0.32 s at a load of 22 on 10 cores, against
    // 0.76 to 0.79 s at the same load when each Prompt measured the Library too. Then it took 0.9 to
    // 1.3 s at loads of 100 to 311, and 5.2 to 15.9 s, median 8.5 s, in the 23 runs saved on
    // 2026-12-07, a day of loads of 236 to 575, past Vitest's 5 s (My-Prompt-Manager-lb0v).
    it('restores a backup of 150 Prompts of 19,000 ASCII characters, 2.9 MB stored, within a 5 MB quota', { timeout: 30_000 }, async () => {
      expect(chrome.storage.local.QUOTA_BYTES).toBe(5_242_880);
      const backup = library(150, 'x'.repeat(19_000));
      const imported: Prompt[] = [];

      // In one batch, as SettingsView restores a Backup
      await storageManager.importPrompts(backup, { imported: (prompt) => { imported.push(prompt); }, refused: () => undefined });

      expect(imported).toEqual(backup);
      expect(await storageManager.getPrompts()).toHaveLength(150);
    });

    it('takes a Prompt of 20,000 Chinese characters, 60 KB stored, as Admission allows 20,000 characters', async () => {
      const chinese = '中'.repeat(PROMPT_LIMITS.content);

      await expect(storageManager.savePrompt({ ...onePrompt, content: chinese })).resolves.toMatchObject({ content: chinese });
    });

    describe('with Chrome storage 97.5% full, 26 KB under the 98% safety threshold', () => {
      const asciiText = 'x'.repeat(19_000);

      beforeEach(() => {
        // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
        const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
        vi.mocked(getBytesInUse).mockResolvedValue(0.975 * chrome.storage.local.QUOTA_BYTES);
      });

      it('takes a new Prompt of 19,000 ASCII characters, which stores 19 KB', async () => {
        await expect(storageManager.savePrompt({ ...onePrompt, content: asciiText })).resolves.toMatchObject({ content: asciiText });
      });

      it('takes an edit that adds 19,000 ASCII characters to a Prompt', async () => {
        await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'short', content: 'x' })] });

        await expect(storageManager.updatePrompt('short', { content: asciiText })).resolves.toMatchObject({ content: asciiText });
      });
    });
  });

  describe('Category Operations', () => {
    it('should save a new category', async () => {
      const categoryData = {
        name: 'Test Category',
        color: '#FF0000'
      };

      const savedCategory = await storageManager.saveCategory(categoryData);

      expect(savedCategory).toMatchObject(categoryData);
      expect(savedCategory.id).toBeDefined();

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('categories');
      const categories = result.categories as Category[];
      expect(categories).toContainEqual(savedCategory);
    });

    it('should prevent duplicate category names', async () => {
      const existingCategory: Category = {
        id: '1',
        name: 'Existing Category'
      };
      await chrome.storage.local.set({ categories: [existingCategory] });

      await expect(storageManager.saveCategory({ name: 'Existing Category' }))
        .rejects.toThrow('Category with name "Existing Category" already exists');
    });

    it('should get all categories with default category', async () => {
      const categories = await storageManager.getCategories();

      expect(categories).toHaveLength(1);
      expect(categories[0].name).toBe(DEFAULT_CATEGORY);
    });

    it('should update a category', async () => {
      const category: Category = {
        id: '1',
        name: 'Original Name',
        color: '#FF0000'
      };
      await chrome.storage.local.set({ categories: [category] });

      const updatedCategory = await storageManager.updateCategory('1', {
        name: 'Updated Name',
        color: '#00FF00'
      });

      expect(updatedCategory.name).toBe('Updated Name');
      expect(updatedCategory.color).toBe('#00FF00');
    });

    it('should delete category and update affected prompts', async () => {
      const categoryToDelete: Category = {
        id: 'cat1',
        name: 'Category To Delete'
      };
      const defaultCategory: Category = {
        id: 'default',
        name: DEFAULT_CATEGORY
      };
      await chrome.storage.local.set({ categories: [defaultCategory, categoryToDelete] });

      const affectedPrompt: Prompt = {
        id: 'prompt1',
        title: 'Affected Prompt',
        content: 'Content',
        category: 'Category To Delete',
        createdAt: FIXED_TIME.getTime(),
        updatedAt: FIXED_TIME.getTime()
      };
      await chrome.storage.local.set({ prompts: [affectedPrompt] });

      await storageManager.deleteCategory('cat1');

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get(['categories', 'prompts']);
      const categories = result.categories as Category[];
      const prompts = result.prompts as Prompt[];
      expect(categories).not.toContainEqual(categoryToDelete);
      expect(prompts[0].category).toBe(DEFAULT_CATEGORY);
    });

    it('should prevent deletion of default category', async () => {
      const defaultCategory: Category = {
        id: 'default',
        name: DEFAULT_CATEGORY
      };
      await chrome.storage.local.set({ categories: [defaultCategory] });

      await expect(storageManager.deleteCategory('default'))
        .rejects.toThrow('Cannot delete the default category');
    });

    describe('undoing a deletion (restoreCategory)', () => {
      const EARLIER = FIXED_TIME.getTime() - 60_000;
      const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
      const notes: Category = { id: 'notes', name: 'Notes', color: '#0F766E' };
      const prompt = (id: string, category: string): Prompt =>
        buildPrompt({ id, title: id, content: 'Content', category, createdAt: EARLIER, updatedAt: EARLIER });

      beforeEach(async () => {
        await chrome.storage.local.set({
          categories: [{ id: 'default', name: DEFAULT_CATEGORY }, work, notes],
          prompts: [prompt('in-work', 'Work'), prompt('already-uncategorized', DEFAULT_CATEGORY), prompt('in-notes', 'Notes')]
        });
      });

      it('puts the Category back at its place with its colour, and its Prompts with their last edit', async () => {
        const deleted = await storageManager.deleteCategory('work');
        expect(deleted).toEqual({
          category: work,
          index: 1,
          movedPrompts: [{ id: 'in-work', updatedAt: EARLIER, movedAt: FIXED_TIME.getTime() }],
          sharedBearers: [],
          namesakes: [],
          renewedIds: []
        });

        const restored = await storageManager.restoreCategory(deleted);

        expect(restored).toEqual(work);
        const result = await chrome.storage.local.get(['categories', 'prompts']);
        expect((result.categories as Category[]).map(c => c.id)).toEqual(['default', 'work', 'notes']);
        const byId = new Map((result.prompts as Prompt[]).map(p => [p.id, p]));
        expect(byId.get('in-work')).toMatchObject({ category: 'Work', updatedAt: EARLIER });
        expect(byId.get('already-uncategorized')?.category).toBe(DEFAULT_CATEGORY);
        expect(byId.get('in-notes')?.category).toBe('Notes');
      });

      it('moves back a Prompt edited since the deletion, keeping that edit', async () => {
        const deleted = await storageManager.deleteCategory('work');
        vi.setSystemTime(FIXED_TIME.getTime() + 5_000);
        await storageManager.updatePrompt('in-work', { title: 'Edited' });

        await storageManager.restoreCategory(deleted);

        const result = await chrome.storage.local.get('prompts');
        const edited = (result.prompts as Prompt[]).find(p => p.id === 'in-work');
        expect(edited).toMatchObject({ category: 'Work', title: 'Edited', updatedAt: FIXED_TIME.getTime() + 5_000 });
      });

      it('leaves in its new Category a Prompt the user moved since the deletion', async () => {
        const deleted = await storageManager.deleteCategory('work');
        await storageManager.updatePrompt('in-work', { category: 'Notes' });

        await storageManager.restoreCategory(deleted);

        const result = await chrome.storage.local.get('prompts');
        expect((result.prompts as Prompt[]).find(p => p.id === 'in-work')?.category).toBe('Notes');
      });

      // My-Prompt-Manager-uqrd: the Undo gives back the name a DeletedCategory carries past the refusals
      // Admission makes on every other route ("" or over the limit), so only a deletion may make one. These
      // checks are compile-time: `npm run typecheck` fails if an `@ts-expect-error` below stops being an error
      it('takes only what deleteCategory resolves to: a DeletedCategory cannot be written out or spread', async () => {
        const deleted = await storageManager.deleteCategory('work');
        const fields: { category: Category; index: number } = deleted; // it widens to its fields, which the UI reads
        // @ts-expect-error an object literal is not a DeletedCategory
        const literal: DeletedCategory = { category: { id: 'forged', name: '' }, index: 1, movedPrompts: [], namesakes: [] };
        // @ts-expect-error spreading a DeletedCategory does not give one back
        const spread: DeletedCategory = { ...deleted, category: { ...deleted.category, name: 'L'.repeat(5_000) } };
        // Of StorageManager's methods, deleteCategory alone gives one, and restoreCategory takes one; nothing
        // else the storage module exports gives one, and none can be constructed
        type GivingOne<T> = { [K in keyof T]: T[K] extends (...args: never[]) => DeletedCategory | Promise<DeletedCategory> ? K : never }[keyof T];
        expectTypeOf<GivingOne<StorageManager>>().toEqualTypeOf<'deleteCategory'>();
        expectTypeOf<GivingOne<typeof StorageManager>>().toEqualTypeOf<never>();
        expectTypeOf<GivingOne<typeof import('../storage')>>().toEqualTypeOf<never>();
        expectTypeOf<typeof DeletedCategory extends new () => unknown ? true : false>().toEqualTypeOf<false>();
        expectTypeOf(storageManager.restoreCategory).parameter(0).toEqualTypeOf<DeletedCategory>();

        expect([fields, literal, spread]).toHaveLength(3);
      });

      it('is refused when another Category took the name meanwhile, ignoring case', async () => {
        const deleted = await storageManager.deleteCategory('work');
        await storageManager.saveCategory({ name: 'WORK' });

        await expect(storageManager.restoreCategory(deleted)).rejects.toThrow('Category with name "Work" already exists');
        const result = await chrome.storage.local.get('prompts');
        expect((result.prompts as Prompt[]).find(p => p.id === 'in-work')?.category).toBe(DEFAULT_CATEGORY);
      });

      // My-Prompt-Manager-1d9p: the Undo gives back the name the Library held, as the upgrade pass keeps a
      // stored name. A name creating a Category refuses, "" or over the limit, can be stored all the same: a
      // hand edit, or an earlier Release (1.8.2's importCategory stored a Backup's name as given), and the
      // pass keeps it. Refused at the Undo, the Category was lost and its Prompts stayed in the default
      // Category. A name that cleaning empties the pass does not keep: it merges that Category into the
      // default Category, and the Undo refuses it
      describe('a Category whose name creating one refuses, which a hand edit or an earlier Release left stored', () => {
        const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
        const overLimit = 'L'.repeat(PROMPT_LIMITS.category + 10);

        it.each([
          ['named ""', ''],
          [`with a name of ${String(overLimit.length)} characters`, overLimit]
        ])('%s, comes back as it was, at its place, with its colour and its Prompts', async (_, name) => {
          const legacy: Category = { id: 'legacy', name, color: '#DB2777' };
          await chrome.storage.local.set({
            categories: [uncategorized, legacy, notes],
            prompts: [prompt('legacy-1', name), prompt('in-notes', 'Notes'), prompt('legacy-2', name)]
          });
          const deleted = await storageManager.deleteCategory('legacy');
          vi.setSystemTime(FIXED_TIME.getTime() + 5_000);
          await storageManager.updatePrompt('legacy-2', { title: 'Edited' });

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(legacy);

          const result = await chrome.storage.local.get(['categories', 'prompts']);
          expect(result.categories).toEqual([uncategorized, legacy, notes]);
          expect(result.prompts).toMatchObject([
            { id: 'legacy-1', category: name, updatedAt: EARLIER },
            { id: 'in-notes', category: 'Notes', updatedAt: EARLIER },
            { id: 'legacy-2', category: name, title: 'Edited', updatedAt: FIXED_TIME.getTime() + 5_000 }
          ]);
        });

        // The Undo is still a route of Admission: what it changes in a name is what Admission and the
        // upgrade pass change in a stored one, a Hidden character a hand edit left since the last pass
        it('comes back cleaned of a Hidden character a hand edit left in its name, as its Prompts do', async () => {
          const legacy: Category = { id: 'legacy', name: 'Drafts\u{200B}' };
          await chrome.storage.local.set({
            categories: [uncategorized, legacy],
            prompts: [prompt('legacy-1', legacy.name)]
          });
          const deleted = await storageManager.deleteCategory('legacy');

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual({ ...legacy, name: 'Drafts' });

          const result = await chrome.storage.local.get(['categories', 'prompts']);
          expect(result.categories).toEqual([uncategorized, { ...legacy, name: 'Drafts' }]);
          expect(result.prompts).toMatchObject([{ id: 'legacy-1', category: 'Drafts', updatedAt: EARLIER }]);
        });

        // A name that cleaning empties is no name the Library keeps: the upgrade pass would merge the
        // Category into the default Category, its Prompts with it. So the Undo refuses it, as Admission
        // did before, and the Prompts stay where the pass would put them
        it.each([
          ['a space', ' '],
          ['a zero-width space', '\u{200B}'],
          ['spaces around a zero-width space', ' \u{200B} ']
        ])('named only %s, is refused, its Prompts staying in the default Category, and nothing is written', async (_, name) => {
          const legacy: Category = { id: 'legacy', name, color: '#DB2777' };
          await chrome.storage.local.set({
            categories: [uncategorized, legacy, notes],
            prompts: [prompt('legacy-1', name), prompt('in-notes', 'Notes')]
          });
          const deleted = await storageManager.deleteCategory('legacy');
          const before = await chrome.storage.local.get(['categories', 'prompts']);

          await expect(storageManager.restoreCategory(deleted)).rejects.toMatchObject({ name: 'AdmissionRefusedError', message: 'Category name is required' });

          expect(await chrome.storage.local.get(['categories', 'prompts'])).toEqual(before);
          expect(before.categories).toEqual([uncategorized, notes]);
          expect(before.prompts).toMatchObject([
            { id: 'legacy-1', category: DEFAULT_CATEGORY },
            { id: 'in-notes', category: 'Notes' }
          ]);
        });

        // The Undo alone gives back such a name: creating a Category, renaming one and restoring one from
        // a Backup still refuse it at Admission, with nothing written. The Category renamed holds no
        // Prompt, so the refusal is the rename's own, not that of a Prompt moved with it
        it.each([
          ['named ""', '', 'Category name is required'],
          [`with a name of ${String(overLimit.length)} characters`, overLimit, `Category name cannot exceed ${String(PROMPT_LIMITS.category)} characters`]
        ])('%s, is still refused when a Category is created, renamed or restored from a Backup', async (_, name, reason) => {
          await chrome.storage.local.set({ categories: [uncategorized, work, notes, { id: 'idle', name: 'Idle' }] });
          const before = await chrome.storage.local.get(['categories', 'prompts']);

          await expect(storageManager.saveCategory({ name })).rejects.toMatchObject({ name: 'AdmissionRefusedError', message: reason });
          await expect(storageManager.updateCategory('idle', { name })).rejects.toMatchObject({ name: 'AdmissionRefusedError', message: reason });
          await expect(storageManager.importCategory({ id: 'backup', name })).rejects.toMatchObject({ name: 'AdmissionRefusedError', message: reason });

          expect(await chrome.storage.local.get(['categories', 'prompts'])).toEqual(before);
        });
      });

      // My-Prompt-Manager-7aim: the Undo leaves the Library as the upgrade pass would leave the Library as it
      // was before the deletion. The pass keeps two Categories whose names were already the same ignoring
      // case, a pair an earlier Release left (Work and work): the Undo puts the deleted one back beside the
      // other, as it was. Two of the very same name ("" and "" from 1.8.2's importCategory) are one since
      // My-Prompt-Manager-3dh7: the read and the pass merge the later into the first. The pass merges a Category whose name,
      // cleaned, meets another's, which a hand edit since the last pass can leave: the Undo moves the deleted
      // Category's Prompts into the Category that holds the name. Both were refused: the Category was lost
      // and its Prompts stayed in the default Category
      describe('beside a Category that held its name when it was deleted, as the upgrade pass would leave the Library as it was', () => {
        const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
        const COLORS = ['#DB2777', '#0F766E', '#2563EB'];
        const overLimit = 'L'.repeat(PROMPT_LIMITS.category + 1);

        /** The Library before the deletion: these Categories, c0, c1… in this order, each with a Prompt, p0, p1…, and a Prompt in the default Category */
        const libraryOf = (names: readonly string[]) => ({
          categories: [uncategorized, ...names.map((name, at): Category => ({ id: `c${String(at)}`, name, color: COLORS[at % COLORS.length] }))],
          prompts: [...names.map((name, at) => prompt(`p${String(at)}`, name)), prompt('in-default', DEFAULT_CATEGORY)]
        });
        const storedLibrary = () => chrome.storage.local.get(['categories', 'prompts']);
        const storeLibrary = async (library: ReturnType<typeof libraryOf>): Promise<void> => {
          await chrome.storage.local.clear();
          await chrome.storage.local.set(library);
        };
        /** What the upgrade pass leaves of a Library */
        const passedOver = async (library: ReturnType<typeof libraryOf>) => {
          await storeLibrary(library);
          await storageManager.upgradeStoredData();
          return storedLibrary();
        };

        it.each([
          ['Work beside work, Work deleted', ['Work', 'work'], 0],
          ['Work beside work, work deleted', ['Work', 'work'], 1],
          [`a name of ${String(overLimit.length)} characters beside the same in lowercase`, [overLimit, overLimit.toLowerCase()], 1]
        ])('%s: the pass keeps both, and the Undo puts it back as it was, at its place, with its colour and its Prompts', async (_, names, at) => {
          const before = libraryOf(names);
          expect(await passedOver(before)).toEqual(before);
          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory(`c${String(at)}`);
          expect(deleted.namesakes).toEqual([{ id: `c${String(1 - at)}`, name: names[1 - at] }]);

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(before.categories[at + 1]);

          expect(await storedLibrary()).toEqual(before);
        });

        // My-Prompt-Manager-3dh7: "" beside "", which 1.8.2's importCategory left, is a pair of the very same
        // name, which the read and the pass merge into the first, its Prompts naming it already. Deleting the
        // first moves the Prompts of both into the default Category, and the Undo puts it back with them, as
        // the pass leaves the Library; the second, merged at the read, is not found
        it('"" beside "": the pass merges the second into the first; the first deleted comes back with the Prompts of both, and the second is not found', async () => {
          const before = libraryOf(['', '']);
          const passed = await passedOver(before);
          expect(passed).toEqual({ categories: [uncategorized, before.categories[1]], prompts: before.prompts });

          await storeLibrary(before);
          await expect(storageManager.deleteCategory('c1')).rejects.toThrow('Category with id c1 not found');
          expect(await storedLibrary()).toEqual(passed);

          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory('c0');
          expect(deleted.namesakes).toEqual([]);
          expect((await storedLibrary()).prompts).toMatchObject([
            { id: 'p0', category: DEFAULT_CATEGORY },
            { id: 'p1', category: DEFAULT_CATEGORY },
            { id: 'in-default', category: DEFAULT_CATEGORY }
          ]);

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(before.categories[1]);

          expect(await storedLibrary()).toEqual(passed);
        });

        // The Category that holds the name is the one the pass keeps: the first of the two, or of a pair it
        // keeps the one spelled as the merged name, cleaned, else the first
        it.each([
          ['Drafts and a zero-width space, after drafts', ['drafts', 'Drafts\u{200B}'], 1, 0],
          ['" Drafts", after drafts', ['drafts', ' Drafts'], 1, 0],
          ['Work and a zero-width space, after the pair work and Work', ['work', 'Work', 'Work\u{200B}'], 2, 1],
          ['WORK and a zero-width space, after the pair work and Work', ['work', 'Work', 'WORK\u{200B}'], 2, 0]
        ])('%s: the pass merges it into the Category that holds its name, cleaned, and so does the Undo, which writes what the pass would', async (_, names, at, into) => {
          const before = libraryOf(names);
          const passed = await passedOver(before);
          expect(passed.categories).not.toContainEqual(before.categories[at + 1]);
          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory(`c${String(at)}`);

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(before.categories[into + 1]);

          expect(await storedLibrary()).toEqual(passed);
          expect((await storedLibrary()).prompts).toContainEqual({ ...before.prompts[at], category: names[into] });
        });

        // The pass keeps the first of the two in the stored order and merges the other into it. The Undo
        // keeps the Category in the Library, as the user has had it since the deletion, and merges into it the
        // one coming back: the same Prompts end up together, under the name the Library shows
        it('Drafts and a zero-width space, before drafts: its Prompts go into drafts, which stays as it is, where the pass would keep Drafts', async () => {
          const before = libraryOf(['Drafts\u{200B}', 'drafts']);
          const passed = await passedOver(before);
          expect(passed.categories).toEqual([uncategorized, { ...before.categories[1], name: 'Drafts' }]);
          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory('c0');

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(before.categories[2]);

          expect(await storedLibrary()).toEqual({
            categories: [uncategorized, before.categories[2]],
            prompts: [{ ...before.prompts[0], category: 'drafts' }, before.prompts[1], before.prompts[2]]
          });
        });

        // A hand edit since the last pass can leave the other Category's name to clean, not the deleted one's:
        // the Undo, which gives the clean name back as it was, puts back the Library as it was, and the pass
        // merges the two as it would have
        it.each([
          ['Work, before Work and a zero-width space', ['Work', 'Work\u{200B}'], 0],
          ['Work, after Work and a zero-width space', ['Work\u{200B}', 'Work'], 1]
        ])('%s: the Undo puts it back as it was, and the pass then merges the two as it would have', async (_, names, at) => {
          const before = libraryOf(names);
          const passed = await passedOver(before);
          expect(passed.categories).toHaveLength(2);
          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory(`c${String(at)}`);
          // The other does not hold its name until cleaned
          expect(deleted.namesakes).toEqual([]);

          await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(before.categories[at + 1]);

          expect(await storedLibrary()).toEqual(before);
          await storageManager.upgradeStoredData();
          expect(await storedLibrary()).toEqual(passed);
        });

        it('moves into it only the Prompts the deletion moved that are still in the default Category, one edited meanwhile keeping its edit', async () => {
          const before = libraryOf(['drafts', 'Drafts\u{200B}', 'Notes']);
          before.prompts.push(prompt('p1-moved', 'Drafts\u{200B}'), prompt('p1-edited', 'Drafts\u{200B}'));
          await storeLibrary(before);
          const deleted = await storageManager.deleteCategory('c1');
          vi.setSystemTime(FIXED_TIME.getTime() + 5_000);
          await storageManager.updatePrompt('p1-moved', { category: 'Notes' });
          vi.setSystemTime(FIXED_TIME.getTime() + 6_000);
          await storageManager.updatePrompt('p1-edited', { title: 'Edited' });

          await storageManager.restoreCategory(deleted);

          expect((await storedLibrary()).prompts).toMatchObject([
            { id: 'p0', category: 'drafts', updatedAt: EARLIER },
            { id: 'p1', category: 'drafts', updatedAt: EARLIER },
            { id: 'p2', category: 'Notes', updatedAt: EARLIER },
            { id: 'in-default', category: DEFAULT_CATEGORY, updatedAt: EARLIER },
            { id: 'p1-moved', category: 'Notes', updatedAt: FIXED_TIME.getTime() + 5_000 },
            { id: 'p1-edited', category: 'drafts', title: 'Edited', updatedAt: FIXED_TIME.getTime() + 6_000 }
          ]);
        });

        // A name taken after the deletion is neither a pair the pass keeps nor a merge it makes: the Library
        // as it was held no other Category of that name. So the Undo still refuses it: it puts no second
        // Category beside the one that took the name, and no Prompt into a Category made since
        it.each([
          ['the other of the pair renamed, and a new Category given the name', ['Work', 'work'], 'Category with name "Work" already exists'],
          ['its name cleaned given to a new Category', ['Drafts\u{200B}'], 'Category with name "Drafts" already exists']
        ])('is still refused, nothing written, with %s meanwhile', async (_, names, message) => {
          await storeLibrary(libraryOf(names));
          const deleted = await storageManager.deleteCategory('c0');
          if (names.length > 1) {
            await storageManager.updateCategory('c1', { name: 'Office' });
          }
          await storageManager.saveCategory({ name: names[0].toUpperCase() });
          const after = await storedLibrary();

          await expect(storageManager.restoreCategory(deleted)).rejects.toThrow(message);

          expect(await storedLibrary()).toEqual(after);
        });

        // Nor is a name the other Category took since by a rename, from another window or by a Backup
        // restore that names it by id: the Library as it was held no Category of that very name beside the
        // deleted one. Put back, two Categories would bear the same name (Work and Work), and deleting one
        // would move the Prompts of both to the default Category
        it.each([
          ['Work deleted, work renamed Work', ['Work', 'work'], 'c0', (): Promise<unknown> => storageManager.updateCategory('c1', { name: 'Work' }), 'Work'],
          ['Work deleted, work renamed WORK', ['Work', 'work'], 'c0', (): Promise<unknown> => storageManager.updateCategory('c1', { name: 'WORK' }), 'Work'],
          ['Work deleted, work renamed Work by a Backup that names it by id', ['Work', 'work'], 'c0', (): Promise<unknown> => storageManager.importCategory({ id: 'c1', name: 'Work' }), 'Work'],
          ['Work deleted, Work and a zero-width space renamed Work', ['Work', 'Work\u{200B}'], 'c0', (): Promise<unknown> => storageManager.updateCategory('c1', { name: 'Work' }), 'Work'],
          ['Work deleted, work deleted too and made again', ['Work', 'work'], 'c0', async (): Promise<unknown> => {
            await storageManager.deleteCategory('c1');
            return storageManager.saveCategory({ name: 'work' });
          }, 'Work'],
          ['Drafts and a zero-width space deleted, drafts, which held its name, renamed Drafts', ['drafts', 'Drafts\u{200B}'], 'c1', (): Promise<unknown> => storageManager.updateCategory('c0', { name: 'Drafts' }), 'Drafts']
        ])('is refused, nothing written: %s meanwhile', async (_, names, id, rename, name) => {
          await storeLibrary(libraryOf(names));
          const deleted = await storageManager.deleteCategory(id);
          await rename();
          const after = await storedLibrary();

          await expect(storageManager.restoreCategory(deleted)).rejects.toThrow(`Category with name "${name}" already exists`);

          expect(await storedLibrary()).toEqual(after);
        });

        // Both of two Categories that shared a name deleted, from two windows, and both deletions undone: the
        // one deleted second did not count the other, gone by then, among those that held its name, so its
        // Undo, after the other's, is refused as for a name taken since. drafts, deleted first, did not count
        // Drafts and a zero-width space either, which held its name only once cleaned
        it.each([
          ['Work and work', ['Work', 'work'], ['c0', 'c1'], ['Work', 'Category with name "work" already exists']],
          ['Work and work', ['Work', 'work'], ['c1', 'c0'], ['work', 'Work']],
          ['drafts and Drafts with a zero-width space', ['drafts', 'Drafts\u{200B}'], ['c0', 'c1'], ['drafts', 'Category with name "Drafts" already exists']],
          ['drafts and Drafts with a zero-width space', ['drafts', 'Drafts\u{200B}'], ['c1', 'c0'], ['Drafts', 'Category with name "drafts" already exists']],
          // Of three an earlier Release left, which the pass keeps: work counted only WORK, as it was still, so
          // with Work back first, which it did not count, it is refused all the same
          ['Work, work and WORK', ['Work', 'work', 'WORK'], ['c0', 'c1'], ['Work', 'Category with name "work" already exists']]
        ])('%s (%j): c0 then c1 deleted, undone in the order %j: %j', async (_, names, order, outcomes) => {
          await storeLibrary(libraryOf(names));
          const deleted = { c0: await storageManager.deleteCategory('c0'), c1: await storageManager.deleteCategory('c1') };
          const undo = (id: string): Promise<string> =>
            storageManager.restoreCategory(deleted[id as keyof typeof deleted]).then(category => category.name, (error: Error) => error.message);

          expect([await undo(order[0]), await undo(order[1])]).toEqual(outcomes);
        });

        // Against the pass itself, on every Library these names make: the Categories a Library the pass has
        // cleaned can hold (a pair from an earlier Release among them), and a deleted one named as a hand edit
        // or an earlier Release can leave it, at each place. After the Undo, the pass finds what it finds in
        // the Library as it was. Where they differ, it is said: a name cleaning empties is refused (1d9p), its
        // Prompts keeping the deletion's time, and where the pass keeps the deleted Category, first, and
        // merges into it the one after it, the Undo merges the other way, the same Prompts together
        // 684 Libraries, each written, passed over, deleted from, undone and passed over again: 240 to 320 ms
        // alone, three runs at a load of 49 (2026-12-14), so a timeout for a more loaded machine
        // (docs/TESTING.md, Time and load)
        it('agrees with the pass on every Library of these names', { timeout: 60_000 }, async () => {
          const OTHERS = ['Work', 'work', '', 'Notes'];
          const DELETED = ['Work', 'WORK', 'Work\u{200B}', ' work ', '', '\u{200B}', ' ', 'uncategorized', ' Uncategorized', 'Notes\u{200B}', 'New', overLimit];
          const sequences: string[][] = [[], ...OTHERS.map(a => [a]), ...OTHERS.flatMap(a => OTHERS.map(b => [a, b]))];
          const grouped = (library: Awaited<ReturnType<typeof storedLibrary>>): string[] =>
            (library.prompts as Prompt[]).map(p => `${p.id}:${p.category.toLowerCase()}`);
          let cases = 0;

          for (const others of sequences) {
            for (const name of DELETED) {
              for (let at = 0; at <= others.length; at++) {
                const names = [...others.slice(0, at), name, ...others.slice(at)];
                const before = libraryOf(names);
                const label = JSON.stringify(names) + ' deleting ' + JSON.stringify(name);
                const passed = await passedOver(before);
                await storeLibrary(before);
                let deleted: Awaited<ReturnType<typeof storageManager.deleteCategory>>;
                try {
                  deleted = await storageManager.deleteCategory(`c${String(at)}`);
                } catch (error) {
                  // A later Category of the very same name as one before it ("" beside ""): the read merged it
                  // into that one, as the pass does, and its id is not found (My-Prompt-Manager-3dh7)
                  expect((error as Error).message, label).toBe(`Category with id c${String(at)} not found`);
                  expect(names.slice(0, at), label).toContain(name);
                  await storageManager.upgradeStoredData();
                  expect(await storedLibrary(), label).toEqual(passed);
                  cases += 1;
                  continue;
                }
                const undone = await storageManager.restoreCategory(deleted).then(c => c, (error: unknown) => error);
                await storageManager.upgradeStoredData();
                const after = await storedLibrary();
                cases += 1;

                if (undone instanceof Error) {
                  expect(undone.message, label).toBe('Category name is required');
                  expect(after.categories, label).toEqual(passed.categories);
                  expect(grouped(after), label).toEqual(grouped(passed));
                } else if ((undone as Category).id !== deleted.category.id && (passed.categories as Category[]).some(c => c.id === deleted.category.id)) {
                  // Merged into a Category after it, where the pass keeps the deleted one, first
                  expect(Number((undone as Category).id.slice(1)), label).toBeGreaterThan(at);
                  expect(grouped(after), label).toEqual(grouped(passed));
                } else {
                  expect(after, label).toEqual(passed);
                }
              }
            }
          }
          // 57 places (1 in an empty Library, 2 beside one Category, 3 among two) for each of the 12 names
          expect(cases).toBe(684);
        });
      });
    });

    // My-Prompt-Manager-ou48: a stored entry that is not a Category is skipped, as readPrompts skips
    // what is not a Prompt, so the read neither throws (Error Loading Data at every opening) nor hands
    // the render an entry it cannot draw (a TypeError)
    describe('reading Categories that storage holds malformed', () => {
      const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
      const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
      const notes: Category = { id: 'notes', name: 'Notes', color: '#0F766E' };

      const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;

      it.each<{ stored: string; value: unknown[] }>([
        { stored: '[null, Uncategorized, Work]', value: [null, uncategorized, work] },
        { stored: '[Uncategorized, null, Work]', value: [uncategorized, null, work] },
        { stored: '[Uncategorized, an entry without a name, Work]', value: [uncategorized, { id: 'nameless', color: '#0F766E' }, work] },
        { stored: '[an entry whose name is a number, Uncategorized, Work]', value: [{ id: 'numbered', name: 42 }, uncategorized, work] },
        { stored: '[Uncategorized, a string, Work, a list]', value: [uncategorized, 'Notes', work, ['Notes']] }
      ])('$stored reads as Uncategorized and Work, and writes nothing', async ({ value }) => {
        await chrome.storage.local.set({ categories: value });
        vi.mocked(chrome.storage.local.set).mockClear();

        const categories = await storageManager.getCategories();

        // Every field as stored, in the stored order: nothing renamed, recoloured or reordered
        expect(categories).toEqual([uncategorized, work]);
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(await storedCategories()).toEqual(value);
      });

      it('a stored value that is not a list reads as no Categories: the default Category alone, written as for an empty store', async () => {
        await chrome.storage.local.set({ categories: { id: 'work', name: 'Work' } });

        const categories = await storageManager.getCategories();

        expect(categories).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }]);
        expect(await storedCategories()).toEqual(categories);
      });

      it('without the default Category stored: it is written first, every stored entry kept after it in its order, the malformed ones as they are', async () => {
        const nameless = { id: 'nameless' };
        await chrome.storage.local.set({ categories: [null, work, nameless, notes] });

        const categories = await storageManager.getCategories();

        const created = categories[0];
        expect(categories).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }, work, notes]);
        expect(await storedCategories()).toEqual([created, null, work, nameless, notes]);

        // Read again: the same default Category, nothing written
        vi.mocked(chrome.storage.local.set).mockClear();
        expect(await storageManager.getCategories()).toEqual([created, work, notes]);
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
      });
    });

    // My-Prompt-Manager-szi4: two Categories with one id, which only a hand edit leaves (importCategory
    // matches a Backup's Category by its id). Every writer finds the first by that id. The Categories
    // Section did not render: CategoryManager's check for a Category that appears compared the number of
    // the Categories' ids (3) with the size of the set of the ids it knew (2), never equal, and set that set
    // at every render ("Too many re-renders"). Deleting the first took both off the screen, as useCategories
    // takes off every Category with the deleted id, while the other stayed stored; then its Undo was
    // refused, the other holding its id
    describe('reading Categories that share an id, which a hand edit can leave', () => {
      const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
      const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
      // Work's entry copied by hand and renamed: it kept Work's id
      const other: Category = { id: 'work', name: 'Other', color: '#10B981' };
      const notes: Category = { id: 'notes', name: 'Notes', color: '#0F766E' };
      const EARLIER = FIXED_TIME.getTime() - 60_000;

      const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;
      const ids = (categories: readonly Category[]): string[] => categories.map(category => category.id);

      it('each Category after the first that carries an id is given a new one, written once, every other field and entry as it is, in its place', async () => {
        const nameless = { id: 'work' };
        await chrome.storage.local.set({ categories: [uncategorized, work, null, other, nameless, notes] });
        vi.mocked(chrome.storage.local.set).mockClear();

        const categories = await storageManager.getCategories();

        const renewed = categories[2];
        expect(categories).toEqual([uncategorized, work, { ...other, id: renewed.id }, notes]);
        expect(renewed.id).toEqual(expect.any(String));
        expect(new Set(ids(categories)).size).toBe(4);
        // An entry that is not a Category is not compared, and stays as it is, the one that carries the id included
        expect(await storedCategories()).toEqual([uncategorized, work, null, renewed, nameless, notes]);
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);

        // Read again: the same ids, nothing written
        vi.mocked(chrome.storage.local.set).mockClear();
        expect(await storageManager.getCategories()).toEqual(categories);
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
      });

      it.each<{ stored: string; categories: Category[]; kept: number[] }>([
        { stored: 'three Categories with one id', categories: [uncategorized, work, other, { ...notes, id: 'work' }], kept: [0, 1] },
        { stored: 'a Category with the id of the default Category', categories: [uncategorized, { ...work, id: 'default' }, notes], kept: [0, 2] },
        { stored: 'two pairs', categories: [uncategorized, work, other, notes, { ...uncategorized, name: 'Ideas', id: 'notes' }], kept: [0, 1, 3] },
        // Ids compared as stored: two stored with none share one too
        { stored: 'two Categories stored with no id', categories: [uncategorized, { name: 'Ideas' } as Category, { name: 'Drafts' } as Category], kept: [0, 1] }
      ])('$stored: the first of each keeps its id, the others take one each, of their own', async ({ categories: stored, kept }) => {
        await chrome.storage.local.set({ categories: stored });

        const categories = await storageManager.getCategories();

        expect(new Set(ids(categories)).size).toBe(stored.length);
        expect(categories.map(({ id: _id, ...fields }) => fields)).toEqual(stored.map(({ id: _id, ...fields }) => fields));
        stored.forEach((category, index) => {
          expect(categories[index].id === category.id, category.name).toBe(kept.includes(index));
        });
        expect(await storedCategories()).toEqual(categories);
      });

      it('without the default Category stored: one write, the default Category first and the Category that shares an id given a new one', async () => {
        await chrome.storage.local.set({ categories: [work, other] });
        vi.mocked(chrome.storage.local.set).mockClear();

        const categories = await storageManager.getCategories();

        expect(categories).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }, work, { ...other, id: expect.any(String) }]);
        expect(new Set(ids(categories)).size).toBe(3);
        expect(await storedCategories()).toEqual(categories);
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
      });

      it('a writer that reads them first gives the other its own id: deleting Work leaves it, and the Undo puts Work back beside it, with its Prompts', async () => {
        await chrome.storage.local.set({
          categories: [uncategorized, work, other, notes],
          prompts: [
            buildPrompt({ id: 'in-work', category: 'Work', createdAt: EARLIER, updatedAt: EARLIER }),
            buildPrompt({ id: 'in-other', category: 'Other', createdAt: EARLIER, updatedAt: EARLIER })
          ]
        });

        const deleted = await storageManager.deleteCategory('work');

        expect(deleted.category).toEqual(work);
        const left = await storedCategories() as Category[];
        expect(left).toEqual([uncategorized, { ...other, id: expect.any(String) }, notes]);
        expect(left[1].id).not.toBe('work');

        await expect(storageManager.restoreCategory(deleted)).resolves.toEqual(work);

        expect(await storedCategories()).toEqual([uncategorized, work, left[1], notes]);
        const byId = new Map(((await chrome.storage.local.get('prompts')).prompts as Prompt[]).map(p => [p.id, p]));
        expect(byId.get('in-work')).toMatchObject({ category: 'Work', updatedAt: EARLIER });
        expect(byId.get('in-other')?.category).toBe('Other');
      });
    });

    // My-Prompt-Manager-95bk: the writers agree with getCategories. They find and compare only the
    // stored entries that are a Category, and write every other entry back as it is, in its place,
    // so a malformed entry neither fails the write (a raw TypeError shown as a name refusal in the
    // Category sheet) nor is taken for the Category it shares an id with
    describe('writing Categories over entries that storage holds malformed', () => {
      const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
      const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
      const ROSE = '#E11D48';
      const EARLIER = FIXED_TIME.getTime() - 60_000;
      const inWork = buildPrompt({ id: 'in-work', title: 'In Work', content: 'Work content', category: 'Work', createdAt: EARLIER, updatedAt: EARLIER });
      const inDefault = buildPrompt({ id: 'in-default', title: 'In default', content: 'Default content', category: DEFAULT_CATEGORY, createdAt: EARLIER, updatedAt: EARLIER });

      const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;
      const categoryOf = async (id: string): Promise<string | undefined> =>
        ((await chrome.storage.local.get('prompts')).prompts as Prompt[]).find(p => p.id === id)?.category;

      describe.each<{ stored: string; malformed: unknown }>([
        { stored: '[Uncategorized, null, Work]', malformed: null },
        { stored: '[Uncategorized, an entry whose name is a number, Work]', malformed: { id: 'numbered', name: 42 } },
        { stored: '[Uncategorized, an entry without a name, Work]', malformed: { id: 'nameless', color: '#0F766E' } },
        { stored: '[Uncategorized, an entry without a name that carries the id of Work, Work]', malformed: { id: 'work' } }
      ])('$stored', ({ malformed }) => {
        beforeEach(async () => {
          await chrome.storage.local.set({ categories: [uncategorized, malformed, work], prompts: [inWork, inDefault] });
        });

        it('saveCategory adds the Category after every stored entry, each kept as it is', async () => {
          const saved = await storageManager.saveCategory({ name: 'Notes', color: '#0F766E' });

          expect(saved).toEqual({ id: expect.any(String), name: 'Notes', color: '#0F766E' });
          expect(await storedCategories()).toEqual([uncategorized, malformed, work, saved]);
          expect(await storageManager.getCategories()).toEqual([uncategorized, work, saved]);
        });

        it('saveCategory still refuses the name of a stored Category, ignoring case, and writes nothing', async () => {
          await expect(storageManager.saveCategory({ name: 'work' })).rejects.toThrow('Category with name "work" already exists');

          expect(await storedCategories()).toEqual([uncategorized, malformed, work]);
        });

        it('updateCategory recolors Work, and only Work', async () => {
          const updated = await storageManager.updateCategory('work', { color: ROSE });

          expect(updated).toEqual({ ...work, color: ROSE });
          expect(await storedCategories()).toEqual([uncategorized, malformed, { ...work, color: ROSE }]);
        });

        it('updateCategory renames Work in its place and moves its Prompts with it (the rename path)', async () => {
          const updated = await storageManager.updateCategory('work', { name: 'Office' });

          expect(updated).toEqual({ ...work, name: 'Office' });
          expect(await storedCategories()).toEqual([uncategorized, malformed, { ...work, name: 'Office' }]);
          expect(await categoryOf('in-work')).toBe('Office');
          expect(await categoryOf('in-default')).toBe(DEFAULT_CATEGORY);
        });

        it('updateCategory still refuses a rename into the name of another stored Category, ignoring case, and writes nothing', async () => {
          await expect(storageManager.updateCategory('work', { name: 'uncategorized' }))
            .rejects.toThrow('Category with name "uncategorized" already exists');

          expect(await storedCategories()).toEqual([uncategorized, malformed, work]);
          expect(await categoryOf('in-work')).toBe('Work');
        });

        it('deleteCategory removes Work alone and moves its Prompts to the default Category', async () => {
          const deleted = await storageManager.deleteCategory('work');

          expect(deleted).toEqual({
            category: work,
            index: 2,
            movedPrompts: [{ id: 'in-work', updatedAt: EARLIER, movedAt: FIXED_TIME.getTime() }],
            sharedBearers: [],
            namesakes: [],
            renewedIds: []
          });
          expect(await storedCategories()).toEqual([uncategorized, malformed]);
          expect(await categoryOf('in-work')).toBe(DEFAULT_CATEGORY);
        });

        it('restoreCategory puts Work back in its place, with its Prompts', async () => {
          const deleted = await storageManager.deleteCategory('work');

          const restored = await storageManager.restoreCategory(deleted);

          expect(restored).toEqual(work);
          expect(await storedCategories()).toEqual([uncategorized, malformed, work]);
          expect(await categoryOf('in-work')).toBe('Work');
        });

        it('importCategory renames Work, matched by its id, in its place and moves its Prompts with it', async () => {
          const imported = await storageManager.importCategory({ id: 'work', name: 'Office', color: work.color });

          expect(imported).toEqual({ ...work, name: 'Office' });
          expect(await storedCategories()).toEqual([uncategorized, malformed, { ...work, name: 'Office' }]);
          expect(await categoryOf('in-work')).toBe('Office');
        });

        it('importCategory gives the colour of a Backup Category named like Work, ignoring case, to Work, which keeps its id and name', async () => {
          const imported = await storageManager.importCategory({ id: 'backup-work', name: 'WORK', color: ROSE });

          expect(imported).toEqual({ ...work, color: ROSE });
          expect(await storedCategories()).toEqual([uncategorized, malformed, { ...work, color: ROSE }]);
        });

        it('importCategory adds a new Category after every stored entry, each kept as it is', async () => {
          const notes: Category = { id: 'notes', name: 'Notes', color: '#0F766E' };

          await expect(storageManager.importCategory(notes)).resolves.toEqual(notes);

          expect(await storedCategories()).toEqual([uncategorized, malformed, work, notes]);
        });
      });

      describe('[null, Work], without the default Category stored', () => {
        beforeEach(async () => {
          await chrome.storage.local.set({ categories: [null, work], prompts: [inWork] });
        });

        it('saveCategory writes the default Category first, then adds the Category, null kept in its place', async () => {
          const saved = await storageManager.saveCategory({ name: 'Notes' });

          expect(await storedCategories()).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }, null, work, saved]);
        });

        it('updateCategory writes the default Category first, then renames Work and moves its Prompts', async () => {
          await storageManager.updateCategory('work', { name: 'Office' });

          expect(await storedCategories()).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }, null, { ...work, name: 'Office' }]);
          expect(await categoryOf('in-work')).toBe('Office');
        });
      });
    });
  });

  describe('Race Condition Prevention', () => {
    it('should handle concurrent prompt saves without corruption', async () => {
      const promptData1 = {
        title: 'Prompt 1',
        content: 'Content 1',
        category: DEFAULT_CATEGORY
      };
      const promptData2 = {
        title: 'Prompt 2',
        content: 'Content 2',
        category: DEFAULT_CATEGORY
      };

      // Simulate concurrent saves
      const [savedPrompt1, savedPrompt2] = await Promise.all([
        storageManager.savePrompt(promptData1),
        storageManager.savePrompt(promptData2)
      ]);

      expect(savedPrompt1.id).not.toBe(savedPrompt2.id);

      // Verify using chrome.storage API
      const result = await chrome.storage.local.get('prompts');
      const prompts = result.prompts as Prompt[];
      expect(prompts).toHaveLength(2);
      expect(prompts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: savedPrompt1.id, title: savedPrompt1.title }),
          expect.objectContaining({ id: savedPrompt2.id, title: savedPrompt2.title })
        ])
      );
    });

    it('should handle concurrent updates to different prompts', async () => {
      const prompt1: Prompt = {
        id: '1',
        title: 'Prompt 1',
        content: 'Content 1',
        category: DEFAULT_CATEGORY,
        createdAt: FIXED_TIME.getTime(),
        updatedAt: FIXED_TIME.getTime()
      };
      const prompt2: Prompt = {
        id: '2',
        title: 'Prompt 2',
        content: 'Content 2',
        category: DEFAULT_CATEGORY,
        createdAt: FIXED_TIME.getTime(),
        updatedAt: FIXED_TIME.getTime()
      };
      await chrome.storage.local.set({ prompts: [prompt1, prompt2] });

      const [updated1, updated2] = await Promise.all([
        storageManager.updatePrompt('1', { title: 'Updated 1' }),
        storageManager.updatePrompt('2', { title: 'Updated 2' })
      ]);

      expect(updated1.title).toBe('Updated 1');
      expect(updated2.title).toBe('Updated 2');
    });

    describe('Mutex Race Condition Fix Verification', () => {
      it('should prevent race condition in lock acquisition timing gap', async () => {
        // This test specifically targets the bug scenario where two operations
        // check for locks simultaneously before either has set their lock

        const executionOrder: string[] = [];

        // Create prompts with controlled execution timing - all launched immediately
        const operation1 = storageManager.savePrompt({
          title: 'Prompt 1',
          content: 'Content 1',
          category: DEFAULT_CATEGORY
        }).then((result) => {
          executionOrder.push('op1-complete');
          return result;
        });

        const operation2 = storageManager.savePrompt({
          title: 'Prompt 2',
          content: 'Content 2',
          category: DEFAULT_CATEGORY
        }).then((result) => {
          executionOrder.push('op2-complete');
          return result;
        });

        const operation3 = storageManager.savePrompt({
          title: 'Prompt 3',
          content: 'Content 3',
          category: DEFAULT_CATEGORY
        }).then((result) => {
          executionOrder.push('op3-complete');
          return result;
        });

        // Wait for all operations
        const results = await Promise.all([operation1, operation2, operation3]);

        // Verify all operations completed in order (sequential, not parallel)
        expect(executionOrder).toEqual(['op1-complete', 'op2-complete', 'op3-complete']);

        // Verify all prompts were saved
        const prompts = await storageManager.getPrompts();
        expect(prompts).toHaveLength(3);

        // Verify each prompt exists with unique ID
        expect(results[0].id).not.toBe(results[1].id);
        expect(results[1].id).not.toBe(results[2].id);
        expect(results[0].id).not.toBe(results[2].id);
      });

      it('should handle rapid concurrent category imports without data loss', async () => {
        // This test simulates the exact bug scenario: 3 concurrent category imports
        // where the middle one (cat2) was lost due to race condition

        const categories = [
          { id: 'cat1', name: 'Category 1' },
          { id: 'cat2', name: 'Category 2' },
          { id: 'cat3', name: 'Category 3' }
        ];

        // Import all 3 categories simultaneously (mimics parallel import bug)
        const importPromises = categories.map(cat =>
          storageManager.importCategory(cat)
        );

        const results = await Promise.all(importPromises);

        // Verify all 3 categories were imported successfully
        expect(results).toHaveLength(3);
        expect(results[0].name).toBe('Category 1');
        expect(results[1].name).toBe('Category 2');
        expect(results[2].name).toBe('Category 3');

        // Verify all categories exist in storage (the critical check)
        const storedCategories = await storageManager.getCategories();
        const categoryNames = storedCategories.map(c => c.name);

        // Should have all 3 imported categories plus the default category
        expect(storedCategories).toHaveLength(4);
        expect(categoryNames).toContain('Category 1');
        expect(categoryNames).toContain('Category 2');
        expect(categoryNames).toContain('Category 3');
        expect(categoryNames).toContain(DEFAULT_CATEGORY);
      });

      it('should maintain lock queue integrity when operations fail', async () => {
        // Test that failed operations don't break the lock queue for subsequent operations

        const executionOrder: string[] = [];

        // Operation 1: Will succeed
        const operation1 = storageManager.savePrompt({
          title: 'Success 1',
          content: 'Content 1',
          category: DEFAULT_CATEGORY
        }).then(() => {
          executionOrder.push('op1-success');
        });

        // Operation 2: Will fail (updating non-existent prompt)
        const operation2 = storageManager.updatePrompt('non-existent-id', {
          title: 'Updated'
        }).catch(() => {
          executionOrder.push('op2-failed');
        });

        // Operation 3: Should still succeed even though op2 failed
        const operation3 = storageManager.savePrompt({
          title: 'Success 2',
          content: 'Content 2',
          category: DEFAULT_CATEGORY
        }).then(() => {
          executionOrder.push('op3-success');
        });

        await Promise.all([operation1, operation2, operation3]);

        // Verify execution order is maintained despite failure
        expect(executionOrder).toEqual(['op1-success', 'op2-failed', 'op3-success']);

        // Verify both successful prompts were saved
        const prompts = await storageManager.getPrompts();
        expect(prompts).toHaveLength(2);
        expect(prompts.map(p => p.title)).toContain('Success 1');
        expect(prompts.map(p => p.title)).toContain('Success 2');
      });

      it('should handle 10 concurrent operations without data corruption', async () => {
        // Stress test: Verify mutex scales to many concurrent operations

        const operationCount = 10;
        const operations = Array.from({ length: operationCount }, (_, i) =>
          storageManager.savePrompt({
            title: `Concurrent Prompt ${i + 1}`,
            content: `Content ${i + 1}`,
            category: DEFAULT_CATEGORY
          })
        );

        const results = await Promise.all(operations);

        // Verify all operations completed successfully
        expect(results).toHaveLength(operationCount);

        // Verify all prompts have unique IDs
        const ids = results.map(p => p.id);
        const uniqueIds = new Set(ids);
        expect(uniqueIds.size).toBe(operationCount);

        // Verify all prompts were saved to storage
        const prompts = await storageManager.getPrompts();
        expect(prompts).toHaveLength(operationCount);

        // Verify each prompt exists with correct title
        for (let i = 1; i <= operationCount; i++) {
          const expectedTitle = `Concurrent Prompt ${i}`;
          expect(prompts.some(p => p.title === expectedTitle)).toBe(true);
        }
      });

      it('should prevent interleaved execution across different lock keys', async () => {
        // Verify that different lock keys (prompts vs categories) can run in parallel
        // but operations on the SAME key remain sequential

        const executionLog: Array<{ time: number; operation: string }> = [];

        // These should run in parallel (different lock keys)
        const promptOp1 = storageManager.savePrompt({
          title: 'Prompt A',
          content: 'Content A',
          category: DEFAULT_CATEGORY
        }).then(() => {
          executionLog.push({ time: Date.now(), operation: 'prompt-A' });
        });

        const categoryOp1 = storageManager.saveCategory({
          name: 'Category A'
        }).then(() => {
          executionLog.push({ time: Date.now(), operation: 'category-A' });
        });

        // These should run sequentially AFTER their respective first operations
        const promptOp2 = storageManager.savePrompt({
          title: 'Prompt B',
          content: 'Content B',
          category: DEFAULT_CATEGORY
        }).then(() => {
          executionLog.push({ time: Date.now(), operation: 'prompt-B' });
        });

        const categoryOp2 = storageManager.saveCategory({
          name: 'Category B'
        }).then(() => {
          executionLog.push({ time: Date.now(), operation: 'category-B' });
        });

        await Promise.all([promptOp1, categoryOp1, promptOp2, categoryOp2]);

        // Verify all operations completed
        expect(executionLog).toHaveLength(4);

        // Verify sequential ordering within each lock key
        const promptOps = executionLog.filter(log => log.operation.startsWith('prompt'));
        const categoryOps = executionLog.filter(log => log.operation.startsWith('category'));

        // Prompt operations should be in order: A then B
        expect(promptOps[0].operation).toBe('prompt-A');
        expect(promptOps[1].operation).toBe('prompt-B');
        expect(promptOps[1].time).toBeGreaterThanOrEqual(promptOps[0].time);

        // Category operations should be in order: A then B
        expect(categoryOps[0].operation).toBe('category-A');
        expect(categoryOps[1].operation).toBe('category-B');
        expect(categoryOps[1].time).toBeGreaterThanOrEqual(categoryOps[0].time);

        // Verify data integrity
        const prompts = await storageManager.getPrompts();
        const categories = await storageManager.getCategories();
        expect(prompts).toHaveLength(2);
        expect(categories.map(c => c.name)).toContain('Category A');
        expect(categories.map(c => c.name)).toContain('Category B');
      });
    });
  });

  describe('Error Handling', () => {
    it('should handle storage quota exceeded error', async () => {
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(
        new Error('QUOTA_EXCEEDED: Storage quota exceeded')
      );

      await expect(storageManager.savePrompt({
        title: 'Test',
        content: 'Test',
        category: DEFAULT_CATEGORY
      })).rejects.toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Storage quota exceeded. Please delete some prompts to free up space.'
      });
    });

    it('should handle storage API unavailable error', async () => {
      vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(
        new Error('storage API unavailable')
      );

      await expect(storageManager.getPrompts()).rejects.toMatchObject({
        type: 'STORAGE_UNAVAILABLE',
        message: 'Storage API is unavailable. Please try again later.'
      });
    });

    it('should handle data corruption error', async () => {
      (vi.mocked(chrome.storage.local.get) as any).mockResolvedValueOnce({
        prompts: null // Invalid data should return empty array
      });

      const data = await storageManager.getPrompts();
      expect(Array.isArray(data)).toBe(true);
      expect(data).toEqual([]);
    });
  });

  describe('Utility Methods', () => {
    it('should get all data', async () => {
      const allData = await storageManager.getAllData();

      expect(allData).toHaveProperty('prompts');
      expect(allData).toHaveProperty('categories');
      expect(allData).toHaveProperty('settings');
    });

    it('should get storage usage', async () => {
      const usage = await storageManager.getStorageUsage();

      expect(usage).toHaveProperty('used');
      expect(usage).toHaveProperty('total');
      expect(usage.total).toBe(chrome.storage.local.QUOTA_BYTES);
    });

    // The levels are QUOTA_THRESHOLDS: 70%, 85% and 95% of the quota each start the next one
    it.each([
      [69.9, 'safe'],
      [70, 'warning'],
      [84.9, 'warning'],
      [85, 'critical'],
      [94.9, 'critical'],
      [95, 'danger']
    ] as const)('gives the warning level of Chrome storage %s%% full: %s', async (percentFull, warningLevel) => {
      // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
      const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
      vi.mocked(getBytesInUse).mockResolvedValue((chrome.storage.local.QUOTA_BYTES * percentFull) / 100);

      await expect(storageManager.getStorageUsageWithWarnings()).resolves.toMatchObject({ warningLevel });
    });

    it('should export data as JSON', async () => {
      const exportedData = await storageManager.exportData();
      const parsedData = JSON.parse(exportedData) as Record<string, unknown>;

      expect(parsedData).toHaveProperty('prompts');
      expect(parsedData).toHaveProperty('categories');
      expect(parsedData).toHaveProperty('settings');
    });

    it('should keep the pinned flag when importing a single prompt', async () => {
      await restoreOne(buildPrompt({ id: 'single', pinned: true }));
      const prompts = await storageManager.getPrompts();
      expect(prompts.find(p => p.id === 'single')?.pinned).toBe(true);
    });
  });
});
