import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CATEGORY, type Prompt } from '../../types';
import { AdmissionRefusedError } from '../promptAdmission';
import { StorageManager } from '../storage';

/**
 * Admission is enforced inside StorageManager's write path (ADR-001): every route that
 * puts Prompt text or a Category name into the Library is admitted the same way. The one
 * exception is the Undo of a deleted Category, which admits the name the Library held as
 * the upgrade pass admits a stored one (readmitCategoryName, tested in
 * promptAdmission.test.ts; the Undo itself is tested in storage.test.ts).
 */
describe('StorageManager Admission', () => {
  let storageManager: StorageManager;

  const storedPrompts = async (): Promise<unknown> => (await chrome.storage.local.get('prompts')).prompts;
  const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;

  /** What restoring a Backup's Prompts did: the Prompts restored, and the ids Admission refused */
  interface Restored {
    imported: Prompt[];
    refused: string[];
  }

  /** Restores a Backup's Prompts through importPrompts, the route SettingsView takes, in one batch */
  const restoreInOneBatch = async (prompts: readonly Prompt[]): Promise<Restored> => {
    const restored: Restored = { imported: [], refused: [] };
    await storageManager.importPrompts(prompts, {
      imported: (prompt) => { restored.imported.push(prompt); },
      refused: (prompt) => { restored.refused.push(prompt.id); }
    });
    return restored;
  };

  /**
   * The two ways a Backup's Prompts go through importPrompts: one Prompt at a time, each a Backup of
   * its own whose restore reads the Library again; in one batch, which keeps the Library it read,
   * its Categories included, from one Prompt to the next (My-Prompt-Manager-2vxm).
   */
  const RESTORE_ROUTES: readonly [string, (prompts: readonly Prompt[]) => Promise<Restored>][] = [
    ['one Prompt at a time, each a Backup of its own', async (prompts) => {
      const restored: Restored = { imported: [], refused: [] };
      for (const prompt of prompts) {
        const alone = await restoreInOneBatch([prompt]);
        restored.imported.push(...alone.imported);
        restored.refused.push(...alone.refused);
      }
      return restored;
    }],
    ['in one batch', restoreInOneBatch]
  ];

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    storageManager = StorageManager.getInstance();

    await chrome.storage.local.set({
      prompts: [],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('savePrompt', () => {
    it('stores the text verbatim, removing only Hidden characters', async () => {
      const saved = await storageManager.savePrompt({
        title: '  Meta\u200Bdata  ',
        content: '  Summarize the metadata: use <example>x</example> tags;\u202E if onboarding = true\n',
        category: DEFAULT_CATEGORY
      });

      expect(saved).toMatchObject({
        title: 'Metadata',
        content: '  Summarize the metadata: use <example>x</example> tags; if onboarding = true\n'
      });
      expect(await storedPrompts()).toEqual([saved]);
    });

    it('refuses text that is over the limits or empty, and leaves storage untouched', async () => {
      const before = await storedPrompts();

      const tooLong = storageManager.savePrompt({ title: 'T', content: 'x'.repeat(20_001), category: DEFAULT_CATEGORY });
      await expect(tooLong).rejects.toBeInstanceOf(AdmissionRefusedError);
      await expect(tooLong).rejects.toMatchObject({ errors: { content: { reason: 'too_long' } } });

      const empty = storageManager.savePrompt({ title: 'T', content: ' \n ', category: DEFAULT_CATEGORY });
      await expect(empty).rejects.toMatchObject({ errors: { content: { reason: 'empty' } } });

      expect(await storedPrompts()).toEqual(before);
    });
  });

  describe('updatePrompt', () => {
    const seed = {
      id: 'p1',
      title: 'Old title',
      content: 'Old body',
      category: DEFAULT_CATEGORY,
      createdAt: 1,
      updatedAt: 1,
      usageCount: 2,
      lastUsedAt: 1
    };

    it('admits the edit: Hidden characters removed, content kept verbatim', async () => {
      await chrome.storage.local.set({ prompts: [seed] });

      const updated = await storageManager.updatePrompt('p1', {
        title: ' New\u200B title ',
        content: '  <context>x</context> metadata: \n'
      });

      expect(updated).toMatchObject({
        id: 'p1',
        title: 'New title',
        content: '  <context>x</context> metadata: \n',
        usageCount: 2,
        updatedAt: Date.now()
      });
      expect(await storedPrompts()).toEqual([updated]);
    });

    it('refuses an invalid edit and leaves storage untouched', async () => {
      await chrome.storage.local.set({ prompts: [seed] });

      await expect(storageManager.updatePrompt('p1', { content: 'x'.repeat(20_001) })).rejects.toMatchObject({
        name: 'AdmissionRefusedError',
        errors: { content: { reason: 'too_long' } }
      });
      await expect(storageManager.updatePrompt('p1', { title: '  ' })).rejects.toMatchObject({
        errors: { title: { reason: 'empty' } }
      });

      expect(await storedPrompts()).toEqual([seed]);
    });

    it('keeps a legacy over-limit Prompt whole and editable in its other fields', async () => {
      // Over the 20,000-character text limit, but under StorageManager's separate byte limit
      const legacy = { ...seed, content: 'y'.repeat(22_000) };
      await chrome.storage.local.set({ prompts: [legacy] });

      const updated = await storageManager.updatePrompt('p1', { title: 'Renamed' });

      expect(updated.title).toBe('Renamed');
      expect(updated.content).toBe('y'.repeat(22_000));
    });
  });

  describe('importPrompts (Backup restore)', () => {
    const backed = {
      id: 'b1',
      title: 'Restored',
      content: 'Body',
      category: DEFAULT_CATEGORY,
      createdAt: 5,
      updatedAt: 6,
      usageCount: 4,
      lastUsedAt: 6
    };

    it('admits a new Prompt, keeping its id, usage and timestamps', async () => {
      const { imported: [imported] } = await restoreInOneBatch([{
        ...backed,
        title: ' Restored\u{200B} ',
        content: '  <example>x</example>\n'
      }]);

      expect(imported).toEqual({ ...backed, content: '  <example>x</example>\n' });
      expect(await storedPrompts()).toEqual([imported]);
    });

    // Admission removes Hidden characters and nothing else: the content keeps its spaces, tabs and line breaks
    it.each<[string, (typeof backed)[]]>([
      ['a new Prompt', []],
      ['a Prompt that replaces one of the Library', [{ ...backed, content: 'Old body' }]]
    ])('removes the Hidden characters from the content of %s and keeps the rest Verbatim', async (_case, library) => {
      await chrome.storage.local.set({ prompts: library });

      const { imported: [imported] } = await restoreInOneBatch([{
        ...backed,
        content: '  Use <example>\u{200B}x</example>\u{FEFF};\r\n\treply\u{202E}\n\n'
      }]);

      expect(imported.content).toBe('  Use <example>x</example>;\r\n\treply\n\n');
      expect(await storedPrompts()).toEqual([imported]);
    });

    // Removing a tag character joins the lone halves on each side of it into another (My-Prompt-Manager-jqca)
    it.each(RESTORE_ROUTES)('stores no tag character, also one that removing another joins from two lone halves, %s', async (_route, restore) => {
      // 'ok' in tag characters, each between a lone U+DB40 and a lone low half: one pass leaves U+E006F U+E006B
      const hidden = '\uDB40\u{E0001}\uDC6F\uDB40\u{E0001}\uDC6B';

      const { imported } = await restore([{ ...backed, title: `Restored${hidden}`, content: `Hi${hidden}`, category: `Work${hidden}` }]);

      expect(imported).toEqual([{ ...backed, content: 'Hi', category: 'Work' }]);
      expect(await storedPrompts()).toEqual(imported);
      expect(((await storedCategories()) as { name: string }[]).map((category) => category.name)).toEqual([DEFAULT_CATEGORY, 'Work']);
      // JSON keeps a pair as it is and writes a lone half as an escape: a tag character left anywhere shows
      expect(JSON.stringify(await chrome.storage.local.get(null))).not.toMatch(/[\u{E0000}-\u{E007F}]/u);
    });

    it('keeps the usage and createdAt of the Prompt it replaces when the Backup has none (saved before usage tracking)', async () => {
      await chrome.storage.local.set({
        prompts: [{ ...backed, title: 'Old', createdAt: 1, updatedAt: 2, usageCount: 7, lastUsedAt: 900 }]
      });
      const { usageCount: _count, lastUsedAt: _last, createdAt: _created, ...legacy } = backed;

      const { imported: [imported] } = await restoreInOneBatch([{ ...legacy, title: 'New' } as typeof backed]);

      expect(imported).toEqual({
        ...backed,
        title: 'New',
        createdAt: 1,
        usageCount: 7,
        lastUsedAt: 900,
        updatedAt: Date.now()
      });
      expect(await storedPrompts()).toEqual([imported]);
    });

    it("takes the Backup's own usage over the stored one when the Backup has it", async () => {
      await chrome.storage.local.set({ prompts: [{ ...backed, title: 'Old', usageCount: 7, lastUsedAt: 900 }] });

      const { imported: [imported] } = await restoreInOneBatch([{ ...backed, usageCount: 2, lastUsedAt: 50 }]);

      expect(imported).toMatchObject({ usageCount: 2, lastUsedAt: 50 });
    });

    it('fills in missing usage with defaults for a Prompt that replaces nothing', async () => {
      const { usageCount: _count, lastUsedAt: _last, ...legacy } = backed;

      const { imported: [imported] } = await restoreInOneBatch([legacy as typeof backed]);

      // an unused Prompt was last used when it was created
      expect(imported).toMatchObject({ usageCount: 0, lastUsedAt: 5 });
    });

    it('stamps updatedAt with the current time when it replaces an existing Prompt', async () => {
      await chrome.storage.local.set({ prompts: [{ ...backed, title: 'Old', updatedAt: 1 }] });

      const { imported: [imported] } = await restoreInOneBatch([{ ...backed, title: 'New\u{200B}' }]);

      expect(imported).toEqual({ ...backed, title: 'New', updatedAt: Date.now() });
      expect(await storedPrompts()).toEqual([imported]);
    });

    it.each([
      ['over the limit', 'x'.repeat(20_001), 'too_long'],
      ['empty', ' \n ', 'empty']
    ])('refuses a Prompt whose content is %s, skipping and reporting it, and restores the next one', async (_case, content, reason) => {
      const imported: Prompt[] = [];
      const refused: { id: string; error: AdmissionRefusedError }[] = [];

      await storageManager.importPrompts([{ ...backed, id: 'b1', content }, { ...backed, id: 'b2' }], {
        imported: (prompt) => { imported.push(prompt); },
        refused: (prompt, error) => { refused.push({ id: prompt.id, error }); }
      });

      expect(refused).toEqual([{ id: 'b1', error: expect.any(AdmissionRefusedError) }]);
      expect(refused[0].error).toMatchObject({ errors: { content: { reason } } });
      expect(imported).toEqual([{ ...backed, id: 'b2' }]);
      expect(await storedPrompts()).toEqual(imported);
    });

    it('rejects something that is not a Prompt', async () => {
      await expect(restoreInOneBatch([{ title: 'No id' } as never])).rejects.toThrow(/id, title or content/);
    });

    describe.each(RESTORE_ROUTES)('its Category, which the Library may spell differently, restored %s', (_route, restore) => {
      beforeEach(async () => {
        await chrome.storage.local.set({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'c1', name: 'Work' }
          ]
        });
      });

      it.each([
        ['a different case', 'work'],
        ['a different case once admitted', ' WORK\u{200B} ']
      ])('takes the stored spelling when the Backup names it in %s, without counting as an edit', async (_case, category) => {
        const { imported: [imported] } = await restore([{ ...backed, category }]);

        expect(imported).toEqual({ ...backed, category: 'Work' });
        expect(await storedPrompts()).toEqual([imported]);
      });

      it('leaves an exact match as it is', async () => {
        expect(await restore([{ ...backed, category: 'Work' }])).toEqual({ imported: [{ ...backed, category: 'Work' }], refused: [] });
      });

      it('reads the Categories as stored, without creating the default Category', async () => {
        await chrome.storage.local.set({ categories: [{ id: 'c1', name: 'Work' }] });

        await restore([{ ...backed, category: 'work' }]);

        expect(await storedCategories()).toEqual([{ id: 'c1', name: 'Work' }]);
      });
    });

    // My-Prompt-Manager-cx9: every stored Prompt names an existing Category
    describe.each(RESTORE_ROUTES)('its Category, when neither the Backup nor the Library has it, restored %s', (_route, restore) => {
      beforeEach(async () => {
        await chrome.storage.local.set({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'c1', name: 'Work' }
          ]
        });
        vi.mocked(chrome.storage.local.set).mockClear();
      });

      it('creates it from the name, without a colour, in the same atomic write as the Prompt', async () => {
        const { imported: [imported] } = await restore([{ ...backed, category: 'Play' }]);

        expect(imported).toEqual({ ...backed, category: 'Play' });
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'c1', name: 'Work' },
            { id: expect.any(String), name: 'Play' }
          ],
          prompts: [imported]
        });
      });

      it('creates it from the admitted name', async () => {
        const { imported: [imported] } = await restore([{ ...backed, category: ' Play\u{200B} ' }]);

        expect(imported.category).toBe('Play');
        expect(await storedCategories()).toContainEqual({ id: expect.any(String), name: 'Play' });
      });

      it('creates it once when two Prompts name it, the second in another case', async () => {
        const { imported } = await restore([{ ...backed, id: 'b1', category: 'Play' }, { ...backed, id: 'b2', category: 'play' }]);

        expect(imported.map((prompt) => prompt.category)).toEqual(['Play', 'Play']);
        expect(await storedPrompts()).toEqual(imported);
        expect(await storedCategories()).toEqual([
          { id: 'default', name: DEFAULT_CATEGORY },
          { id: 'c1', name: 'Work' },
          { id: expect.any(String), name: 'Play' }
        ]);
      });

      it('puts the default Category first when it is the one missing, as getCategories does', async () => {
        await chrome.storage.local.set({ categories: [{ id: 'c1', name: 'Work' }] });

        await restore([{ ...backed, category: DEFAULT_CATEGORY }]);

        expect(await storedCategories()).toEqual([
          { id: expect.any(String), name: DEFAULT_CATEGORY },
          { id: 'c1', name: 'Work' }
        ]);
      });

      it.each([
        ['names a stored Category', 'Work', []],
        ['names a Category to create', 'Play', [{ id: expect.any(String), name: 'Play' }]]
      ])('keeps the malformed entries the upgrade pass keeps, when the Prompt %s', async (_case, category, added) => {
        const categories = [{ id: 'default', name: DEFAULT_CATEGORY }, null, 'text', { id: 7 }, { id: 'c1', name: 'Work' }];
        await chrome.storage.local.set({ categories });

        expect(await restore([{ ...backed, category }])).toEqual({ imported: [{ ...backed, category }], refused: [] });
        expect(await storedCategories()).toEqual([...categories, ...added]);
      });

      it('creates nothing when the Prompt is refused', async () => {
        expect(await restore([{ ...backed, category: 'Play', content: 'x'.repeat(20_001) }])).toEqual({ imported: [], refused: ['b1'] });

        expect(chrome.storage.local.set).not.toHaveBeenCalled();
      });

      it('creates it after a refused Prompt that names it, for the next Prompt that does', async () => {
        const { imported, refused } = await restore([
          { ...backed, id: 'b1', category: 'Play', content: 'x'.repeat(20_001) },
          { ...backed, id: 'b2', category: 'play' }
        ]);

        expect(refused).toEqual(['b1']);
        expect(imported).toEqual([{ ...backed, id: 'b2', category: 'play' }]);
        expect(await storedCategories()).toEqual([
          { id: 'default', name: DEFAULT_CATEGORY },
          { id: 'c1', name: 'Work' },
          { id: expect.any(String), name: 'play' }
        ]);
      });
    });
  });

  describe('saveCategory', () => {
    it('admits the name: Hidden characters removed and trimmed', async () => {
      const saved = await storageManager.saveCategory({ name: '  Wor\u{200B}k ', color: '#112233' });

      expect(saved).toMatchObject({ name: 'Work', color: '#112233' });
      expect(await storedCategories()).toContainEqual(saved);
    });

    it('treats names that differ only by a Hidden character or surrounding spaces as the same name', async () => {
      await storageManager.saveCategory({ name: 'Work' });

      await expect(storageManager.saveCategory({ name: 'Work\u{200B}' })).rejects.toThrow(/already exists/);
      await expect(storageManager.saveCategory({ name: ' work ' })).rejects.toThrow(/already exists/);
    });

    it('refuses an empty or over-limit name and leaves storage untouched', async () => {
      const before = await storedCategories();

      await expect(storageManager.saveCategory({ name: '   ' })).rejects.toMatchObject({
        name: 'AdmissionRefusedError',
        errors: { category: { reason: 'empty' } }
      });
      await expect(storageManager.saveCategory({ name: 'x'.repeat(51) })).rejects.toMatchObject({
        errors: { category: { reason: 'too_long' } }
      });

      expect(await storedCategories()).toEqual(before);
    });
  });

  describe('updateCategory (rename and its cascade)', () => {
    const prompt = (id: string, category: string) => ({
      id,
      title: `Title ${id}`,
      content: 'Body',
      category,
      createdAt: 1,
      updatedAt: 1,
      usageCount: 0,
      lastUsedAt: 1
    });

    beforeEach(async () => {
      await chrome.storage.local.set({
        categories: [
          { id: 'default', name: DEFAULT_CATEGORY },
          { id: 'c1', name: 'Work' },
          { id: 'c2', name: 'Play' }
        ],
        prompts: [prompt('p1', 'Work'), prompt('p2', 'Play')]
      });
    });

    it('admits the new name and moves the Prompts of that Category to it', async () => {
      const renamed = await storageManager.updateCategory('c1', { name: ' Pro\u{200B}jects ' });

      expect(renamed).toEqual({ id: 'c1', name: 'Projects' });
      expect(await storedPrompts()).toEqual([
        { ...prompt('p1', 'Projects'), updatedAt: Date.now() },
        prompt('p2', 'Play')
      ]);
    });

    it('compares duplicates on the admitted name', async () => {
      await expect(storageManager.updateCategory('c2', { name: 'Work\u{200B}' })).rejects.toThrow(/already exists/);
    });

    it('refuses an empty or over-limit name and changes nothing', async () => {
      const categories = await storedCategories();
      const prompts = await storedPrompts();

      await expect(storageManager.updateCategory('c1', { name: '  ' })).rejects.toMatchObject({
        name: 'AdmissionRefusedError',
        errors: { category: { reason: 'empty' } }
      });
      await expect(storageManager.updateCategory('c1', { name: 'x'.repeat(51) })).rejects.toMatchObject({
        errors: { category: { reason: 'too_long' } }
      });

      expect(await storedCategories()).toEqual(categories);
      expect(await storedPrompts()).toEqual(prompts);
    });
  });

  describe('importCategory (Backup restore)', () => {
    it('admits the name of a new Category', async () => {
      const imported = await storageManager.importCategory({ id: 'c9', name: ' Re\u{200B}stored ', color: '#abcdef' });

      expect(imported).toEqual({ id: 'c9', name: 'Restored', color: '#abcdef' });
      expect(await storedCategories()).toContainEqual(imported);
    });

    it('matches an existing Category by its admitted name and keeps the existing id', async () => {
      await chrome.storage.local.set({
        categories: [
          { id: 'default', name: DEFAULT_CATEGORY },
          { id: 'c1', name: 'Work' }
        ]
      });

      const imported = await storageManager.importCategory({ id: 'other', name: 'Work\u{200B}' });

      expect(imported).toEqual({ id: 'c1', name: 'Work' });
      expect(await storedCategories()).toEqual([
        { id: 'default', name: DEFAULT_CATEGORY },
        { id: 'c1', name: 'Work' }
      ]);
    });

    it('refuses an empty or over-limit name, so the restore can skip and report it', async () => {
      const before = await storedCategories();

      await expect(storageManager.importCategory({ id: 'c9', name: ' ' })).rejects.toMatchObject({
        name: 'AdmissionRefusedError',
        errors: { category: { reason: 'empty' } }
      });
      await expect(storageManager.importCategory({ id: 'c9', name: 'x'.repeat(51) })).rejects.toMatchObject({
        errors: { category: { reason: 'too_long' } }
      });

      expect(await storedCategories()).toEqual(before);
    });

    describe('a name that matches a stored one ignoring case', () => {
      it.each([
        ['the Backup has the Hidden character', 'Work', 'work\u{200B}'],
        ['the Backup has the other case and the Hidden character', 'work', 'Work\u{200B}'],
        ['the Backup has surrounding spaces', 'Work', ' work ']
      ])('keeps the stored id and name, first wins, and takes the colour from the Backup (%s)', async (_case, stored, incoming) => {
        await chrome.storage.local.set({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'c1', name: stored, color: '#000000' }
          ]
        });

        const imported = await storageManager.importCategory({ id: 'c2', name: incoming, color: '#abcdef' });

        expect(imported).toEqual({ id: 'c1', name: stored, color: '#abcdef' });
        expect(await storedCategories()).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }, imported]);
      });

      it("keeps the stored id and name when only the case differs ('WORK' for 'Work'), so the Library's Prompts keep their Category", async () => {
        const inWork = {
          id: 'p1',
          title: 'Title',
          content: 'Body',
          category: 'Work',
          createdAt: 5,
          updatedAt: 6,
          usageCount: 1,
          lastUsedAt: 6
        };
        await chrome.storage.local.set({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'c1', name: 'Work' }
          ],
          prompts: [inWork]
        });

        expect(await storageManager.importCategory({ id: 'c2', name: 'WORK', color: '#abcdef' })).toEqual({
          id: 'c1',
          name: 'Work',
          color: '#abcdef'
        });
        expect(await storedPrompts()).toEqual([inWork]);
      });
    });

    describe('a Backup that names a stored Category by id', () => {
      const prompt = (id: string, category: string) => ({
        id,
        title: `Title ${id}`,
        content: 'Body',
        category,
        createdAt: 5,
        updatedAt: 6,
        usageCount: 1,
        lastUsedAt: 6
      });

      beforeEach(async () => {
        await chrome.storage.local.set({
          categories: [
            { id: 'default', name: DEFAULT_CATEGORY },
            { id: 'W', name: 'Work', color: '#000000' },
            { id: 'H', name: 'Home' }
          ],
          prompts: [prompt('p1', 'Work'), prompt('p2', 'Home')]
        });
        vi.mocked(chrome.storage.local.set).mockClear();
      });

      it('renames it and moves its Prompts with it, without counting as an edit, in one atomic write', async () => {
        const imported = await storageManager.importCategory({ id: 'W', name: ' Renamed\u{200B} ', color: '#123456' });

        expect(imported).toEqual({ id: 'W', name: 'Renamed', color: '#123456' });
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
          categories: [{ id: 'default', name: DEFAULT_CATEGORY }, imported, { id: 'H', name: 'Home' }],
          prompts: [prompt('p1', 'Renamed'), prompt('p2', 'Home')]
        });
      });

      it.each([
        ['exactly', 'Work'],
        ['ignoring case', 'WORK']
      ])("never renames it into another Category's name (%s): the stored name stays, the colour comes from the Backup", async (_case, name) => {
        const imported = await storageManager.importCategory({ id: 'H', name, color: '#123456' });

        expect(imported).toEqual({ id: 'H', name: 'Home', color: '#123456' });
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
          categories: [{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'W', name: 'Work', color: '#000000' }, imported]
        });
        expect(await storedPrompts()).toEqual([prompt('p1', 'Work'), prompt('p2', 'Home')]);
      });

      it('never renames the default Category', async () => {
        const imported = await storageManager.importCategory({ id: 'default', name: 'Everything', color: '#abcdef' });

        expect(imported).toEqual({ id: 'default', name: DEFAULT_CATEGORY, color: '#abcdef' });
        expect(await storedCategories()).toEqual([imported, { id: 'W', name: 'Work', color: '#000000' }, { id: 'H', name: 'Home' }]);
      });

      it('touches no Prompt when the name is the same', async () => {
        const imported = await storageManager.importCategory({ id: 'W', name: 'Work', color: '#abcdef' });

        expect(imported).toEqual({ id: 'W', name: 'Work', color: '#abcdef' });
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
          categories: [{ id: 'default', name: DEFAULT_CATEGORY }, imported, { id: 'H', name: 'Home' }]
        });
      });
    });

    it('drops a colour that is not a hex colour, and keeps the Category', async () => {
      const styled = await storageManager.importCategory({
        id: 'c9',
        name: 'Styled',
        color: 'red; background-image: url(javascript:alert(1))'
      });

      expect(styled).toEqual({ id: 'c9', name: 'Styled' });
      expect(styled).not.toHaveProperty('color');
      expect(await storedCategories()).toContainEqual({ id: 'c9', name: 'Styled' });

      expect(await storageManager.importCategory({ id: 'c8', name: 'Hex', color: '#ABCDEF' })).toEqual({
        id: 'c8',
        name: 'Hex',
        color: '#ABCDEF'
      });
      expect(await storageManager.importCategory({ id: 'c7', name: 'Blank', color: '' })).toEqual({
        id: 'c7',
        name: 'Blank',
        color: ''
      });
    });

    it('gives a Category from a Backup an id when it has none, so none is ever stored without one', async () => {
      const imported = await storageManager.importCategory({ name: 'Restored' } as never);

      expect(imported.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(await storedCategories()).toContainEqual(imported);

      const numbered = await storageManager.importCategory({ id: 7, name: 'Numbered' } as never);

      expect(typeof numbered.id).toBe('string');
      expect(await storedCategories()).toContainEqual(numbered);
    });
  });

  // SettingsView restores the Backup's Categories one at a time, then its Prompts in one batch
  describe.each(RESTORE_ROUTES)('a whole Backup restored, its Categories one at a time and its Prompts %s', (_route, restore) => {
    const prompt = (id: string, category: string) => ({
      id,
      title: `Title ${id}`,
      content: 'Body',
      category,
      createdAt: 5,
      updatedAt: 6,
      usageCount: 1,
      lastUsedAt: 6
    });

    it.each([
      ['the later Category has the Hidden character', ['Work', 'work\u{200B}'], 'Work'],
      ['the first Category has the Hidden character', ['work\u{200B}', 'Work'], 'work']
    ])('ends with one Category and every Prompt naming it (%s)', async (_case, [first, second], kept) => {
      await storageManager.importCategory({ id: 'c1', name: first });
      await storageManager.importCategory({ id: 'c2', name: second });
      await restore([prompt('p1', first), prompt('p2', second)]);

      expect(await storedCategories()).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'c1', name: kept }]);
      expect(await storedPrompts()).toEqual([prompt('p1', kept), prompt('p2', kept)]);
    });

    // My-Prompt-Manager-cx9
    describe('every stored Prompt names an existing Category, when the Backup', () => {
      const categoryNames = async (): Promise<string[]> =>
        ((await storedCategories()) as { name: string }[]).map((category) => category.name);

      it('has no categories section', async () => {
        await restore([prompt('p1', 'Play')]);

        expect(await storedPrompts()).toEqual([prompt('p1', 'Play')]);
        expect(await categoryNames()).toEqual([DEFAULT_CATEGORY, 'Play']);
      });

      it('lists Categories but omits one its Prompts name, also spelled differently or with a Hidden character', async () => {
        await storageManager.importCategory({ id: 'c1', name: 'Work' });
        await restore([prompt('p1', 'Work'), prompt('p2', 'Play'), prompt('p3', ' play\u{200B} ')]);

        expect(await storedPrompts()).toEqual([prompt('p1', 'Work'), prompt('p2', 'Play'), prompt('p3', 'Play')]);
        expect(await categoryNames()).toEqual([DEFAULT_CATEGORY, 'Work', 'Play']);
      });
    });
  });
});
