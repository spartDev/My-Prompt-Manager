import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  admittedText,
  nearLimit,
  type PastedText,
  pastedCategoryName,
  pastedPromptText,
  refusalOf,
  runs
} from '../../test/arbitraries';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { findInvalidImportCategory, findInvalidImportPrompt } from '../../utils';
import { AdmissionRefusedError, PROMPT_LIMITS } from '../promptAdmission';
import { categoriesToRestore, StorageManager } from '../storage';

/**
 * A Backup (CONTEXT.md, Backup) exported then restored, as properties: an exported Library restored
 * into an empty one gives back the same Prompts, field for field, and the same Categories, and the
 * text of any Backup is admitted on restore (Hidden characters removed, labels trimmed, content
 * Verbatim), each Prompt in a Category the Library has, no two named the same ignoring case.
 *
 * Chrome stores each lone surrogate as U+FFFD (tests/e2e/storage/backup-restore-ids.spec.ts), and a restore
 * matches Category names in that form (My-Prompt-Manager-86zn): two names that differ only by a lone
 * surrogate are one Category. The storage fake keeps a lone surrogate as given, so these properties
 * compare names as Chrome stores them (asChromeStoresIt).
 */

const utf8 = { encoder: new TextEncoder(), decoder: new TextDecoder() };

/** Text as Chrome stores it, the model written apart from asStored: UTF-8 writes a lone surrogate as U+FFFD */
const asChromeStoresIt = (text: string): string => utf8.decoder.decode(utf8.encoder.encode(text));

/** A Category name as a restore matches it: as Chrome stores it, ignoring case */
const nameKey = (name: string): string => asChromeStoresIt(name).toLowerCase();

/**
 * The Backup file, as Settings' Export writes it (DataStorageSection, handleExport): the Library's
 * Prompts and Categories, as StorageManager reads them for Settings (SettingsView, loadSettings)
 */
const exportBackup = async (storageManager: StorageManager): Promise<string> =>
  JSON.stringify(
    {
      version: '1.0',
      exportDate: new Date(0).toISOString(),
      prompts: await storageManager.getPrompts(),
      categories: await storageManager.getCategories()
    },
    null,
    2
  );

/** What a restore did: the ids of the Prompts it restored, and of those Admission refused */
interface Restored {
  imported: string[];
  refused: string[];
}

/**
 * Restores a Backup file as Settings' Import does: the file read and checked as DataStorageSection's
 * importFile checks it, then its Categories one by one, each with an id of its own (categoriesToRestore),
 * and its Prompts in one batch, a refusal of Admission skipped (SettingsView, handleImportData)
 */
const restoreBackup = async (storageManager: StorageManager, file: string): Promise<Restored> => {
  const data = JSON.parse(file) as { prompts: Prompt[]; categories?: Category[] };
  expect(findInvalidImportPrompt(data.prompts)).toBeUndefined();
  expect(findInvalidImportCategory(data.categories ?? [])).toBeUndefined();

  for (const category of categoriesToRestore(data.categories ?? [])) {
    try {
      await storageManager.importCategory(category);
    } catch (error) {
      if (!(error instanceof AdmissionRefusedError)) {
        throw error;
      }
    }
  }

  const restored: Restored = { imported: [], refused: [] };
  await storageManager.importPrompts(data.prompts, {
    imported: (prompt) => {
      restored.imported.push(prompt.id);
    },
    refused: (prompt) => {
      restored.refused.push(prompt.id);
    }
  });
  return restored;
};

/** A colour as the Categories store it */
const color = fc.integer({ min: 0, max: 0xffffff }).map((value) => `#${value.toString(16).padStart(6, '0')}`);

/** A Category name as the Library holds it: admitted (as ADR-001 says, not as the code does), and not the Default Category's, ignoring case */
const libraryCategoryName = pastedCategoryName
  .filter((name) => refusalOf('category', name) === undefined)
  .map((name) => admittedText('category', name))
  .filter((name) => name.toLowerCase() !== DEFAULT_CATEGORY.toLowerCase());

/** A Prompt's title and content as the Library holds them: admitted */
const libraryPromptText = pastedPromptText
  .filter((pasted) => refusalOf('title', pasted.title) === undefined && refusalOf('content', pasted.content) === undefined)
  .map((pasted) => ({ title: admittedText('title', pasted.title), content: admittedText('content', pasted.content) }));

const PROMPT_FIELDS = ['title', 'content', 'category'] as const;

/**
 * A Library as the extension holds it: admitted text, Category names unique ignoring case as Chrome stores
 * them, every Prompt in one of them
 */
const library = fc
  .record({
    categories: fc.uniqueArray(fc.record({ name: libraryCategoryName, color: fc.option(color, { nil: undefined }) }), {
      selector: (category) => nameKey(category.name),
      maxLength: 5
    }),
    prompts: fc.array(
      fc.record({
        text: libraryPromptText,
        categoryAt: fc.nat(),
        createdAt: fc.integer({ min: 1, max: 2_000_000_000_000 }),
        editedAfter: fc.nat({ max: 1_000_000_000 }),
        usageCount: fc.nat({ max: 1_000 }),
        usedAfter: fc.nat({ max: 1_000_000_000 }),
        pinned: fc.option(fc.boolean(), { nil: undefined })
      }),
      { maxLength: 8 }
    )
  })
  .map(({ categories, prompts }) => {
    const storedCategories: Category[] = [
      { id: 'default', name: DEFAULT_CATEGORY },
      ...categories.map((category, index) => ({
        id: `category-${String(index)}`,
        name: category.name,
        ...(category.color !== undefined && { color: category.color })
      }))
    ];
    const storedPrompts: Prompt[] = prompts.map((prompt, index) => ({
      id: `prompt-${String(index)}`,
      title: prompt.text.title,
      content: prompt.text.content,
      category: storedCategories[prompt.categoryAt % storedCategories.length].name,
      createdAt: prompt.createdAt,
      updatedAt: prompt.createdAt + prompt.editedAfter,
      usageCount: prompt.usageCount,
      lastUsedAt: prompt.createdAt + prompt.usedAfter,
      ...(prompt.pinned !== undefined && { pinned: prompt.pinned })
    }));
    return { categories: storedCategories, prompts: storedPrompts };
  });

describe('Backups, for any Library and any Backup', () => {
  let storageManager: StorageManager;

  beforeEach(() => {
    storageManager = StorageManager.getInstance();
  });

  it('restores an exported Library into an empty one with the same Prompts, field for field, and the same Categories', async () => {
    await fc.assert(
      fc.asyncProperty(library, async (held) => {
        await chrome.storage.local.clear();
        await chrome.storage.local.set({ prompts: held.prompts, categories: held.categories });
        const exported = { prompts: await storageManager.getPrompts(), categories: await storageManager.getCategories() };
        const file = await exportBackup(storageManager);

        // Moved to an empty Library
        await chrome.storage.local.clear();
        const restored = await restoreBackup(storageManager, file);

        expect(restored.refused).toEqual([]);
        expect(await storageManager.getPrompts()).toEqual(exported.prompts);
        // The empty Library had its own Default Category, which keeps its id
        const categories = await storageManager.getCategories();
        expect(categories.map((category) => (category.name === DEFAULT_CATEGORY ? { ...category, id: 'default' } : category))).toEqual(
          exported.categories
        );
      }),
      runs(100)
    );
  });

  it('admits the text of any Backup on restore: Hidden characters removed, labels trimmed, content Verbatim, each Prompt in a Category the Library has', async () => {
    const backupCategory = fc.record(
      {
        // Two Categories of a Backup can share an id: a Backup taken before the read gave each Category an
        // id of its own (My-Prompt-Manager-szi4) can hold them. A few ids, drawn often, make it a common case
        id: fc.oneof(fc.uuid(), fc.constantFrom('shared-a', 'shared-b')),
        name: fc.oneof({ weight: 4, arbitrary: pastedCategoryName }, { weight: 1, arbitrary: nearLimit(PROMPT_LIMITS.category) }),
        color: fc.oneof(color, fc.constant('not a colour'))
      },
      { requiredKeys: ['name'] }
    );
    const backup = fc
      .record({
        categories: fc.array(backupCategory, { maxLength: 5 }),
        prompts: fc.uniqueArray(
          fc.record({
            id: fc.uuid(),
            text: pastedPromptText,
            // A Prompt names one of the Backup's Categories, or one of its own
            categoryAt: fc.option(fc.nat(), { nil: undefined })
          }),
          { selector: (prompt) => prompt.id, maxLength: 8 }
        )
      })
      .map(({ categories, prompts }) => ({
        categories,
        prompts: prompts.map((prompt) => {
          const category: PastedText =
            prompt.categoryAt === undefined || categories.length === 0
              ? prompt.text.category
              : categories[prompt.categoryAt % categories.length].name;
          return { id: prompt.id, title: prompt.text.title, content: prompt.text.content, category };
        })
      }));

    await fc.assert(
      fc.asyncProperty(backup, async (pasted) => {
        await chrome.storage.local.clear();
        const file = JSON.stringify({
          version: '1.0',
          prompts: pasted.prompts.map((prompt) => ({
            id: prompt.id,
            title: prompt.title.raw,
            content: prompt.content.raw,
            category: prompt.category.raw,
            createdAt: 1,
            updatedAt: 2
          })),
          categories: pasted.categories.map((category) => ({ ...category, name: category.name.raw }))
        });

        const restored = await restoreBackup(storageManager, file);
        const prompts = await storageManager.getPrompts();
        const categoryNames = (await storageManager.getCategories()).map((category) => category.name);

        // No two Categories named the same ignoring case, as Chrome stores them
        expect(new Set(categoryNames.map(nameKey)).size).toBe(categoryNames.length);

        // Each Category of the Backup that Admission must admit is in the Library, ignoring case, as Chrome
        // stores it; one it must refuse is not (no route admits a name that is empty or over the limit)
        const storedNames = categoryNames.map(nameKey);
        for (const category of pasted.categories) {
          const name = nameKey(admittedText('category', category.name));
          if (refusalOf('category', category.name) === undefined) {
            expect(storedNames).toContain(name);
          } else {
            expect(storedNames).not.toContain(name);
          }
        }

        for (const prompt of pasted.prompts) {
          if (PROMPT_FIELDS.some((field) => refusalOf(field, prompt[field]) !== undefined)) {
            // Refused by Admission, skipped and reported
            expect(restored.refused).toContain(prompt.id);
            expect(prompts.find((stored) => stored.id === prompt.id)).toBeUndefined();
            continue;
          }

          const stored = prompts.find((candidate) => candidate.id === prompt.id);
          expect(restored.imported).toContain(prompt.id);
          expect(stored?.title).toBe(admittedText('title', prompt.title));
          expect(stored?.content).toBe(admittedText('content', prompt.content));
          // In the Category of that name, as the Library spells it, ignoring case, as Chrome stores it
          expect(nameKey(stored?.category ?? '')).toBe(nameKey(admittedText('category', prompt.category)));
          expect(categoryNames.map(asChromeStoresIt)).toContain(asChromeStoresIt(stored?.category ?? ''));
        }
      }),
      runs(100)
    );
  });
});
