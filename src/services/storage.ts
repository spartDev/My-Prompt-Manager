import { v4 as uuidv4 } from 'uuid';

import { isValidHexColor } from '../constants/colors';
import {
  type AppError, 
  type Category,
  DEFAULT_CATEGORY,
  DEFAULT_SETTINGS,
  type DeletedCategory,
  type ErrorType,
  type Prompt,
  type Settings,
  type StorageData
} from '../types';
import { AsyncMutex } from '../utils/asyncMutex';
import { ensureStorageAvailable } from '../utils/chromeStorage';
import { toError } from '../utils/error';
import * as Logger from '../utils/logger';
import {
  checkQuotaAvailability,
  isQuotaRefusal,
  type StorageWarningLevel,
  storageWarningLevel,
  storedSize,
  storedSizeWithEntry
} from '../utils/storageQuota';
import type { PromptPack } from '../welcome/types';
import { clearStorageKeepingRecords, withKeptRecordLocks } from './clearStorage';
import { withIconPlacementRepairsLock } from './iconPlacementRepairs';
import {
  AdmissionRefusedError,
  type AdmittedPrompt,
  admit,
  admitEdit,
  admitNew,
  admitRestored,
  asStored,
  identifyStored,
  matchStoredCategory,
  type PromptTextPatch,
  readmitCategoryName,
  readPrompt,
  readPrompts,
  recordUse,
  renewSharedIds,
  repointPrompt,
  returnPrompt,
  type StoredPrompt, 
  scrubStored,
  scrubStoredCategories,
  scrubStoredSettings,
  togglePin
} from './promptAdmission';
import { withSiteSettingsLock } from './siteSettings';
import { withUsageHistoryLock } from './usageHistoryLock';

class StorageError extends Error implements AppError {
  public type: ErrorType;
  public details?: unknown;

  constructor(appError: AppError) {
    super(appError.message);
    this.name = 'StorageError';
    this.type = appError.type;
    this.details = appError.details;
  }
}

/**
 * A refusal of StorageManager's own: a name taken, an id missing, the default Category kept. Typed, so
 * handleStorageError returns it as it is and never reads its text, which can carry a name the user typed
 * that holds Chrome's words, "quota exceeded" or "storage API" (review round 1 of My-Prompt-Manager-khzm)
 */
const refusal = (message: string): StorageError => new StorageError({ type: 'VALIDATION_ERROR', message });

/** The `chrome.storage.local` keys of the Library and the settings; the Library's Prompts are under PROMPTS */
export const STORAGE_KEYS = {
  PROMPTS: 'prompts',
  CATEGORIES: 'categories',
  SETTINGS: 'settings'
} as const;

/**
 * Every key except the prompts key, which only writePrompts, writeCategoriesAndPrompts and writeScrubbed
 * (the upgrade pass, and the read's new ids for Prompts that share one) write.
 */
type NonPromptStorageKey = Exclude<(typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS], typeof STORAGE_KEYS.PROMPTS>;

/** What adding Packs did: the Prompts added and skipped, and the names of the Packs that added at least one. */
export interface AddPacksResult {
  added: number;
  skipped: number;
  packNames: string[];
}

/** Adding Packs, decided before anything is written. */
interface PackPlan {
  /** The Library's stored Categories, as they are, then the ones to create. */
  readonly categories: readonly unknown[];
  /** The Categories to create: the default Category when it is missing, and the Packs' new ones. */
  readonly created: readonly Category[];
  /** The Prompts to add, admitted. */
  readonly prompts: readonly AdmittedPrompt[];
  /** The content of every Prompt of the Library and of the plan, surrounding spaces aside. */
  readonly contents: ReadonlySet<string>;
  readonly skipped: number;
  readonly packNames: readonly string[];
}

/**
 * What restoring a Backup's Prompts says of each one as it goes, in the Backup's order (importPrompts).
 * Called while the restore holds the locks: neither waits on anything.
 */
export interface ImportPromptsReport {
  /**
   * The Prompt is stored, as Admission let it in, under its id as Chrome stores it. `again` when this
   * restore had already stored a Prompt under that id, which it replaced: two Prompts of one Backup with
   * one id, or with ids that differ only by a lone surrogate, are one, the second replacing the first
   * (My-Prompt-Manager-86zn), so the Library gained or replaced one Prompt, not two
   * (My-Prompt-Manager-3dh7).
   */
  readonly imported: (prompt: Prompt, again: boolean) => void;
  /** Admission refused the Prompt: it is skipped and the restore goes on. */
  readonly refused: (prompt: Prompt, error: AdmissionRefusedError) => void;
}

/**
 * The Library as a restore holds it from one Prompt to the next: its Prompts and its Categories
 * (raw, `undefined` when the key is absent) as stored, and the bytes the Prompts take,
 * `storedSize(prompts)`. Read and measured once, after the CATEGORIES and PROMPTS locks are taken,
 * and kept up to date with each write, so the Library cap is checked without measuring the whole
 * Library at every Prompt. It lives only inside those locks: no other context can write the Library
 * meanwhile, and the next restore reads and measures the Library again.
 */
interface RestoringLibrary {
  prompts: StoredPrompt[];
  /** The stored list of Prompts holds entries, readable or not (PromptsToWrite) */
  listed: boolean;
  /** What the next write adds by putting back the stored Prompts as read: once written, nothing (promptsReadBack) */
  readBack: number;
  categories: unknown;
  size: number;
}

/** Two Prompts have the same content when they differ only by surrounding spaces, as a Duplicate pair compares them. */
const contentKey = (prompt: { readonly content: string }): string => prompt.content.trim();

/**
 * A stored entry is a Category when it is an object with a string name, as every reader of the raw
 * value takes one; any other entry (null, a string, an object without a string name) is not. The one
 * test of readCategories and of the Category writers, so a write finds and compares exactly the
 * Categories a read shows. A stored Category is taken as it is, as getCategories always read it.
 */
const isCategory = (entry: unknown): entry is Category =>
  typeof entry === 'object' && entry !== null && 'name' in entry && typeof entry.name === 'string';

/**
 * Reads the value stored under the categories key: its entries that are a Category (isCategory), as
 * they are and in their stored order. An entry that is not one is skipped, as readPrompts skips what
 * is not a Prompt, and a value that is not a list reads as no Categories. Pure: reading never writes,
 * and the entries skipped stay in storage.
 */
const readCategories = (stored: unknown): Category[] =>
  Array.isArray(stored) ? stored.filter(isCategory) : [];

/** A stored Category and its place among the stored entries, those that are not a Category counted. */
interface PlacedCategory {
  readonly index: number;
  readonly category: Category;
}

const placedAt = (entries: readonly unknown[], index: number): PlacedCategory | undefined => {
  const category = entries[index];
  return isCategory(category) ? { index, category } : undefined;
};

/**
 * The stored Category with this id. An entry that is not a Category is never it, even one that
 * carries the id: a rename, a recolor or a deletion changes the Category the user sees.
 */
const categoryWithId = (entries: readonly unknown[], id: string): PlacedCategory | undefined =>
  placedAt(entries, entries.findIndex(entry => isCategory(entry) && entry.id === id));

/**
 * The stored Categories that carry the id of a Category before them, ids compared as stored, which only a
 * hand edit leaves: importCategory matches a Backup's Category by its id, and every other route gives a new
 * Category a new id. Before My-Prompt-Manager-86zn, a restore did leave them from a Backup edited by hand
 * whose Category ids differ only by a lone surrogate, which Chrome stores alike (asStored). Two
 * Categories with one id are one to every writer, which finds the first by it (categoryWithId), and to the
 * screen: CategoryManager's check for a Category that appears never settled on them ("Too many
 * re-renders"), and useCategories took both off the screen when the first was deleted
 * (My-Prompt-Manager-szi4). An entry that is not a Category is not compared.
 */
const categoriesSharingAnId = (entries: readonly unknown[]): PlacedCategory[] => {
  const ids = new Set<unknown>();
  return entries.flatMap((entry, index) => {
    if (!isCategory(entry)) {
      return [];
    }
    if (ids.has(entry.id)) {
      return [{ index, category: entry }];
    }
    ids.add(entry.id);
    return [];
  });
};

/**
 * The entries with a new id given to each Category that carries the id of a Category before it
 * (categoriesSharingAnId), every other field of it and every other entry as it is, in its place: the first
 * keeps the id. The one rule of the read (readCategoriesWithDefault, My-Prompt-Manager-szi4) and of a
 * restore (categoriesToRestore, My-Prompt-Manager-86zn), so the two agree on which Category keeps an id.
 */
const withOwnIds = <T>(entries: readonly T[]): (T | Category)[] => {
  const renewed = new Map(categoriesSharingAnId(entries).map(({ index, category }) => [index, { ...category, id: uuidv4() }]));
  return entries.map((entry, index) => renewed.get(index) ?? entry);
};

/**
 * The places of the stored Categories that bear the very name of a Category before them, names compared as
 * stored, case included (My-Prompt-Manager-3dh7). Before My-Prompt-Manager-86zn, restoring twice a Backup
 * whose Category name holds a lone surrogate made a second Category under the same stored name, as Chrome
 * writes U+FFFD in its place; the restore of 1.8.2 left two Categories named "", and a hand edit can leave
 * the same. A Prompt names its Category by its name, so it sat in both: deleting one moved every Prompt of
 * that name to the default Category and left the other, empty, and renaming one took every Prompt of that
 * name with it. A pair that differs only by case, which
 * an earlier Release left, is not one of them (CONTEXT.md, Category). An entry that is not a Category is not
 * compared.
 */
const categoriesNamedAsOneBefore = (entries: readonly unknown[]): ReadonlySet<number> => {
  const names = new Set<string>();
  const repeated = new Set<number>();
  entries.forEach((entry, index) => {
    if (!isCategory(entry)) {
      return;
    }
    if (names.has(entry.name)) {
      repeated.add(index);
    } else {
      names.add(entry.name);
    }
  });
  return repeated;
};

/**
 * The entries with each Category that bears the very name of one before it merged into that first one
 * (categoriesNamedAsOneBefore): the first keeps its id, its color and its place, each later one is dropped,
 * and no Prompt changes, as each names the first already. A Category has no other field a user sets, so the
 * later one takes away its own id and color only. Every other entry stays as it is, in its order. The one
 * rule of the read (readCategoriesWithDefault), of the restore (categoriesToRestore, names as Chrome stores
 * them) and of the upgrade pass (upgradeStoredData), which applies it before the cleaning, so it keeps the
 * Category the read keeps, and again after; the same array when nothing is merged, so a caller writes only
 * a change.
 */
const withoutRepeatedNames = <T>(entries: readonly T[]): readonly T[] => {
  const repeated = categoriesNamedAsOneBefore(entries);
  return repeated.size === 0 ? entries : entries.filter((_, index) => !repeated.has(index));
};

/**
 * A Backup's Categories as its restore takes them, in their order, before importCategory takes each one
 * (SettingsView, handleImportData). First, each Category that bears the very name of one before it, names
 * compared as Chrome stores them (asStored), is dropped, as the read merges it into that one
 * (withoutRepeatedNames, My-Prompt-Manager-3dh7): a Backup taken before the read merged them holds both, and
 * importCategory, which finds a Category by its id, else by its name, gave the kept one the later one's
 * color, and the restore counted a Category the Library does not hold. Then each id as Chrome stores it
 * (asStored), and a new id given to each Category that carries the id of one before it, as the read gives
 * one (withOwnIds), every other field as it is. A Backup taken before the read did so
 * (My-Prompt-Manager-szi4) can hold two Categories with one id, and two ids that differ only by a lone
 * surrogate are one once stored: importCategory matches a Category by its id, so the second took the
 * first's place, over the Library its color, into an empty Library its name (My-Prompt-Manager-86zn). A
 * Category without a string id is left as it is: importCategory gives it one, and one without a string name
 * is not compared: importCategory refuses it.
 */
export const categoriesToRestore = (backup: readonly Category[]): Category[] => {
  const names = new Set<string>();
  const firsts = backup.filter(category => {
    if (typeof category.name !== 'string') {
      return true;
    }
    const name = asStored(category.name);
    if (names.has(name)) {
      return false;
    }
    names.add(name);
    return true;
  });
  return withOwnIds(firsts.map(category => {
    if (typeof category.id !== 'string') {
      return category;
    }
    const id = asStored(category.id);
    return id === category.id ? category : { ...category, id };
  }));
};

/**
 * How many Prompts a restore of a Backup's Prompts can store, and so the total a restore that stops gives
 * (SettingsView, handleImportData): one to each id as Chrome stores it (asStored), as importPrompts stores the
 * second of two Prompts with one such id in the first's place (My-Prompt-Manager-86zn), and one to each entry
 * without a string id. The Prompts imported are counted the same way (ImportPromptsReport, `again`), so the
 * two agree (My-Prompt-Manager-3dh7).
 */
export const promptsInBackup = (prompts: readonly Prompt[]): number => {
  const ids = new Set<string>();
  let withoutId = 0;
  for (const prompt of prompts) {
    if (typeof prompt.id === 'string') {
      ids.add(asStored(prompt.id));
    } else {
      withoutId += 1;
    }
  }
  return ids.size + withoutId;
};

/**
 * The stored Categories with this name ignoring case, in their stored order, the one at `except` aside.
 * Only Categories are compared: an entry that is not one has no name to take. Category names are unique
 * ignoring case, but for a pair an earlier Release left, which the upgrade pass keeps.
 */
const categoriesNamed = (entries: readonly unknown[], name: string, except?: number): PlacedCategory[] => {
  const key = name.toLowerCase();
  return entries.flatMap((entry, index) =>
    index !== except && isCategory(entry) && entry.name.toLowerCase() === key ? [{ index, category: entry }] : []
  );
};

/** The first stored Category with this name ignoring case, the one at `except` aside (categoriesNamed). */
const categoryNamed = (entries: readonly unknown[], name: string, except?: number): PlacedCategory | undefined =>
  categoriesNamed(entries, name, except)[0];

/**
 * The first stored Category with this name ignoring case, the one at `except` aside, both names compared as
 * Chrome stores them (asStored): how a restore finds a Backup's Category by its name (importCategory).
 * Admission keeps a lone surrogate, which Chrome stores as U+FFFD, so compared as given, a Backup's name that
 * holds one never met its own stored copy, and each restore added the Category again beside it, under the
 * same stored name (My-Prompt-Manager-86zn). The other writers compare names as given (categoryNamed).
 */
const categoryStoredAs = (entries: readonly unknown[], name: string, except?: number): PlacedCategory | undefined => {
  const key = asStored(name).toLowerCase();
  return placedAt(entries, entries.findIndex((entry, index) =>
    index !== except && isCategory(entry) && asStored(entry.name).toLowerCase() === key));
};

/**
 * The only place a DeletedCategory is made, and deleteCategory the only caller: restoreCategory gives back
 * the name it carries past refusals Admission makes on every other route, so no other code may make one
 * (My-Prompt-Manager-uqrd).
 */
const mintDeleted = (fields: {
  category: Category;
  index: number;
  movedPrompts: DeletedCategory['movedPrompts'];
  namesakes: DeletedCategory['namesakes'];
}): DeletedCategory => fields as unknown as DeletedCategory;

/**
 * Where the Undo of a deletion (restoreCategory) gives back the Category when other stored Categories hold
 * `name`, the name it comes back under, ignoring case. Each holder must be as it was at the deletion: one of
 * its namesakes, under the very name it had then. The Undo then does with them what the upgrade pass would
 * have done in the Library as it was before the deletion (planCategoryMerge, My-Prompt-Manager-7aim), but
 * for the tie-break below. It reads only the Categories in the Library at the Undo, so a namesake deleted
 * since, from another window, is not counted (drafts and DRAFTS beside a deleted Drafts and U+200B, drafts
 * deleted since: the Prompts go into DRAFTS, where the pass would have put them into drafts).
 *
 * - None holds it, or one bears the deleted Category's stored name, ignoring case, a pair an earlier Release
 *   left (Work and work), which the pass keeps: undefined, the Category comes back as it was. A pair of the
 *   very same name ("" and "") is merged at the read and by the pass (My-Prompt-Manager-3dh7), so it is never
 *   among the namesakes. One whose own name is the one to clean (Work and U+200B beside Work) does not hold
 *   it: the Library comes back as it was, and the pass merges the two as it would have.
 * - Ones whose names its own, cleaned, meets (drafts, the deleted one being Drafts and U+200B, which a hand
 *   edit can leave), into which the pass would merge it: the one its Prompts go into, spelled as `name`,
 *   else the first. Where the pass keeps the first of the two in the stored order, the deleted one included,
 *   the Undo keeps the one in the Library, as the user has had it since.
 * - One that is not as it was took the name since the deletion: a Category made or renamed since, or a
 *   namesake renamed since, from another window or by a Backup restore that names it by id (work renamed
 *   Work, beside a deleted Work). Refused, as the Library as it was held no Category of that very name
 *   beside it: the Undo puts no Category beside one that took its name, and no Prompt into it.
 */
const undoneInto = (entries: readonly unknown[], deleted: DeletedCategory, name: string): Category | undefined => {
  const holders = categoriesNamed(entries, name);
  const asTheyWere = holders.filter(({ category }) =>
    deleted.namesakes.some(namesake => namesake.id === category.id && namesake.name === category.name)
  );
  if (asTheyWere.length < holders.length) {
    throw refusal(`Category with name "${name}" already exists`);
  }
  const storedName = deleted.category.name.toLowerCase();
  if (holders.length === 0 || asTheyWere.some(({ category }) => category.name.toLowerCase() === storedName)) {
    return undefined;
  }
  return (asTheyWere.find(({ category }) => category.name === name) ?? asTheyWere[0]).category;
};

/** The stored entries with the Category at `index` replaced, every other entry as it is and in its place. */
const replacedAt = (entries: readonly unknown[], index: number, category: Category): unknown[] =>
  entries.map((entry, at) => (at === index ? category : entry));

/**
 * The bytes the stored list of Categories gains when `updated` is written over `stored`, as Chrome
 * stores both (storedSize): its brackets and the comma before an entry added included, negative when
 * it shrinks. A list of Categories is short, so it is measured whole.
 */
const categoriesGrowth = (stored: readonly unknown[], updated: readonly unknown[]): number =>
  storedSize(updated) - storedSize(stored);

/**
 * The bytes the stored list of Prompts gains when `updated`, the same Prompts in the same order,
 * some of them changed, is written over `stored`: each changed Prompt's bytes less those of the one
 * it replaces. The list's brackets and commas stay, so only the Prompts that changed (another
 * object) are measured, not the whole Library.
 */
const promptsGrowth = (stored: readonly StoredPrompt[], updated: readonly StoredPrompt[]): number =>
  updated.reduce((bytes, prompt, index) =>
    prompt === stored[index] ? bytes : bytes + storedSize(prompt) - storedSize(stored[index]), 0);

/**
 * The bytes a key takes in Chrome storage, as getBytesInUse counts them: its name and its JSON (storedSize),
 * and none when it is absent (`undefined`). Chrome stores null as it stores any other value.
 */
const keyBytes = (key: string, value: unknown): number => (value === undefined ? 0 : key.length + storedSize(value));

/** A stored entry readPrompt reads with the same fields and values: it is written back as it is, to the byte. */
const readAsStored = (entry: unknown, prompt: StoredPrompt): boolean => {
  if (typeof entry !== 'object' || entry === null) {
    return false;
  }
  const stored = Object.entries(entry);
  const read = new Map<string, unknown>(Object.entries(prompt));
  return stored.length === read.size && stored.every(([field, value]) => read.has(field) && Object.is(read.get(field), value));
};

/**
 * The bytes a write of the Prompts adds to the value stored under the prompts key beside its own change
 * (My-Prompt-Manager-7cnp). Every write of the Prompts but the upgrade pass's (writeScrubbed, raw) puts
 * back each readable Prompt as readPrompt reads it, and the entries that are not readable as they are
 * (withUnreadable): a Prompt stored before 1.8.0 gains its usage fields, one stored without a Category
 * gains the default one, a value read otherwise is written as read. Only the Prompts readPrompt changes
 * are measured, so a Library stored as read costs no measure. A value that is not a list becomes one,
 * its brackets less the value, and an absent key (`undefined`: a fresh store, or after Clear All Data)
 * gains its name and the brackets. Once written, the Prompts are stored as read and add nothing more.
 */
const promptsReadBack = (stored: unknown): number => {
  if (!Array.isArray(stored)) {
    return keyBytes(STORAGE_KEYS.PROMPTS, []) - keyBytes(STORAGE_KEYS.PROMPTS, stored);
  }
  return stored.reduce<number>((bytes, entry: unknown) => {
    const prompt = readPrompt(entry);
    return prompt === null || readAsStored(entry, prompt) ? bytes : bytes + storedSize(prompt) - storedSize(entry);
  }, 0);
};

/** The stored Prompts as a checked writer reads them, before it writes them back. */
interface PromptsToWrite {
  /** The readable Prompts, as readPrompts reads them */
  readonly prompts: StoredPrompt[];
  /**
   * The stored value is a list that holds entries, readable or not: a Prompt added after them takes a
   * comma before it. A list that holds only entries that are not readable is not empty, as every write
   * keeps them after the Prompts (withUnreadable).
   */
  readonly listed: boolean;
  /** What the write adds by putting them back as read (promptsReadBack) */
  readonly readBack: number;
}

export class StorageManager {
  private static instance: StorageManager | undefined;
  private readonly STORAGE_KEYS = STORAGE_KEYS;

  // Hard limits for storage quota enforcement
  private readonly STORAGE_LIMITS = {
    MAX_PROMPTS: 5000,            // Maximum number of prompts
    // Maximum bytes the Prompts take in Chrome storage: 8 MB of the 10 MB quota, which leaves 2 MB for the
    // usage history (up to 10,000 events) and the other keys. Admission limits a single Prompt's text.
    MAX_TOTAL_SIZE: 8000000
  } as const;

  // Locks for the Prompts, Categories and settings keys, shared with the other contexts (popup, side
  // panel, service worker) through the Web Locks API, so a read-then-write from one context cannot
  // overwrite a write made in between from another, nor write back after Clear All Data.
  // Lock order: CATEGORIES -> PROMPTS -> SETTINGS, then the usage history lock, the Site settings
  // lock, the icon placement repairs lock, the What's new lock and the Welcome lock (those five
  // nested only by Clear All Data and the error screen's Reset Data, both through withEveryLock).
  private readonly mutex = new AsyncMutex({ scope: 'StorageManager' });

  private constructor() {}

  static getInstance(): StorageManager {
    if (!StorageManager.instance) {
      StorageManager.instance = new StorageManager();
    }
    return StorageManager.instance;
  }

  // Prompt operations
  savePrompt(prompt: Omit<Prompt, 'id' | 'createdAt' | 'updatedAt' | 'usageCount' | 'lastUsedAt'>): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        // Admission: remove Hidden characters, trim, refuse empty/over-limit text (ADR-001).
        // Runs before the size and quota estimates so they see the text that will be stored.
        const admission = admitNew(prompt, { id: uuidv4(), now: Date.now() });
        if (!admission.ok) {
          throw new AdmissionRefusedError(admission.errors);
        }
        const newPrompt = admission.prompt;

        const { prompts: existingPrompts, listed, readBack } = await this.readPromptsToWrite();

        // HARD LIMIT: Enforce maximum prompt count
        if (existingPrompts.length >= this.STORAGE_LIMITS.MAX_PROMPTS) {
          throw new StorageError({
            message: `Maximum prompt limit reached (${String(this.STORAGE_LIMITS.MAX_PROMPTS)}). Please delete old prompts.`,
            type: 'STORAGE_QUOTA_EXCEEDED',
            details: {
              current: existingPrompts.length,
              max: this.STORAGE_LIMITS.MAX_PROMPTS
            }
          });
        }

        const updatedPrompts = [...existingPrompts, newPrompt];
        this.checkLibraryCap(storedSize(updatedPrompts));

        // The quota counts what the stored list gains (My-Prompt-Manager-mvme): the Prompt, the comma
        // before it unless the list is empty, and what putting back the others as read adds
        // (My-Prompt-Manager-7cnp)
        await this.checkQuotaForGrowth(readBack + storedSize(newPrompt) + (listed ? 1 : 0));

        await this.writePrompts(updatedPrompts);
        return newPrompt;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * The Library's Prompts, as readPrompts reads them: usage fields missing from older entries are filled in
   * memory only. A read writes one thing only: a new id to each Prompt that carries the id of one before it,
   * which only a hand edit or a restore before My-Prompt-Manager-86zn leaves (renewSharedIds,
   * My-Prompt-Manager-3dh7), under the PROMPTS lock, after reading the Prompts again inside it
   * (readPromptsWithOwnIds), so the write cannot put back Prompts read before another context's write, and
   * two contexts reading at once write once and agree. A Library with no shared id takes no lock and is never
   * written. When Chrome refuses the write at QUOTA_BYTES, the Prompts read as stored (readPromptsWithOwnIds).
   * Never call it while holding PROMPTS (the locks are not reentrant): a locked writer reads through
   * readPromptsWithOwnIds().
   */
  async getPrompts(): Promise<StoredPrompt[]> {
    try {
      const prompts = readPrompts(await this.getStorageData<unknown>(this.STORAGE_KEYS.PROMPTS));
      if (new Set(prompts.map(prompt => prompt.id)).size === prompts.length) {
        return prompts;
      }
      return await this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => readPrompts(await this.readPromptsWithOwnIds()));
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  updatePrompt(id: string, updates: PromptTextPatch): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const { prompts: existingPrompts, readBack } = await this.readPromptsToWrite();
        const promptIndex = existingPrompts.findIndex(p => p.id === id);

        if (promptIndex === -1) {
          throw refusal(`Prompt with id ${id} not found`);
        }

        // Admission: only the fields in the patch are checked; the rest is carried over.
        const admission = admitEdit(existingPrompts[promptIndex], updates, Date.now());
        if (!admission.ok) {
          throw new AdmissionRefusedError(admission.errors);
        }
        const updatedPrompt = admission.prompt;

        // Check if update would increase size (content/title getting longer, or a later time stamped
        // that Chrome writes longer)
        const sizeDelta = storedSize(updatedPrompt) - storedSize(existingPrompts[promptIndex]);
        existingPrompts[promptIndex] = updatedPrompt;

        // Only check the cap if the Prompt grows
        if (sizeDelta > 0) {
          this.checkLibraryCap(storedSize(existingPrompts));
        }
        // The quota counts the edit and what putting back the others as read adds: next to a Prompt
        // stored before 1.8.0, an edit that shortens its Prompt can still add bytes (My-Prompt-Manager-7cnp)
        await this.checkQuotaForGrowth(readBack + sizeDelta);

        await this.writePrompts(existingPrompts);

        return updatedPrompt;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  deletePrompt(id: string): Promise<void> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const existingPrompts = readPrompts(await this.readPromptsWithOwnIds());
        const filteredPrompts = existingPrompts.filter(p => p.id !== id);
        
        if (filteredPrompts.length === existingPrompts.length) {
          throw refusal(`Prompt with id ${id} not found`);
        }

        // Not checked against the quota: a deletion is how the user makes room, though its write, as
        // every write through writePrompts, gives the Prompts stored before 1.8.0 their usage fields
        // (docs/SERVICES_AND_HOOKS.md, quota)
        await this.writePrompts(filteredPrompts);
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  incrementUsageCount(id: string): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const existingPrompts = readPrompts(await this.readPromptsWithOwnIds());
        const promptIndex = existingPrompts.findIndex(p => p.id === id);

        if (promptIndex === -1) {
          throw refusal(`Prompt with id ${id} not found`);
        }

        const updatedPrompt = recordUse(existingPrompts[promptIndex], Date.now());

        // Not checked against the quota: a count adds a byte when it gains a digit below 2,147,483,647, and
        // up to 16 past it, which a Backup can restore and Chrome writes as a double (2147483648.0, 2 bytes
        // over 2147483647; 1.000000000000001e+15, 16 over 1e+15; from 2^53 a use raises the count by 2 or
        // leaves it as it is, and from 2^54 leaves it as it is); lastUsedAt takes the time of the use, which
        // Chrome writes in 18 bytes at most, as many more than the last use as that one is shorter (5 more
        // than a last use at 1.7356896e+12); the Prompt is already inserted (docs/SERVICES_AND_HOOKS.md, quota)
        existingPrompts[promptIndex] = updatedPrompt;
        await this.writePrompts(existingPrompts);

        return updatedPrompt;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  // Pinning is a personal preference, not an edit: it leaves updatedAt untouched.
  // The pin is read under the lock, so rapid toggles never act on a stale value.
  togglePinned(id: string): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const existingPrompts = readPrompts(await this.readPromptsWithOwnIds());
        const promptIndex = existingPrompts.findIndex(p => p.id === id);

        if (promptIndex === -1) {
          throw refusal(`Prompt with id ${id} not found`);
        }

        const updatedPrompt = togglePin(existingPrompts[promptIndex]);

        // Not checked against the quota: a pin adds 14 bytes to a Prompt at most, `,"pinned":true`
        // (docs/SERVICES_AND_HOOKS.md, quota)
        existingPrompts[promptIndex] = updatedPrompt;
        await this.writePrompts(existingPrompts);

        return updatedPrompt;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  // Category operations
  saveCategory(category: Omit<Category, 'id'>): Promise<Category> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, async () => {
      try {
        const newCategory: Category = {
          ...category,
          name: this.admitCategoryName(category.name),
          id: uuidv4()
        };

        const storedCategories = await this.readCategoriesWithDefault();

        // Check for duplicate names (on the admitted name, so invisible differences cannot hide one)
        if (categoryNamed(storedCategories, newCategory.name)) {
          throw refusal(`Category with name "${newCategory.name}" already exists`);
        }

        const updatedCategories = [...storedCategories, newCategory];
        await this.checkQuotaForGrowth(categoriesGrowth(storedCategories, updatedCategories));
        await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);

        return newCategory;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  // Import operations for backup/restore functionality

  /**
   * Restores a Backup's Prompts, in its order, under one hold of the CATEGORIES and PROMPTS locks,
   * so the Library is measured once for the cap rather than at every Prompt (My-Prompt-Manager-2vxm).
   * CATEGORIES before PROMPTS (lock order): a Prompt may name a Category that has to be created.
   * Each Prompt is admitted, checked and written in turn (restorePrompt), and `report` hears of it:
   * a Prompt Admission refuses is skipped and the restore goes on. Any other error (the Library
   * cap, the quota, a Prompt with no id, title or content, a failed write) stops it and rejects:
   * the Prompts restored before it stay stored.
   */
  importPrompts(prompts: readonly Prompt[], report: ImportPromptsReport): Promise<void> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () => this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const library = await this.readRestoringLibrary();
        // The ids this restore has stored a Prompt under, as Chrome stores them (report.imported)
        const restored = new Set<string>();
        for (const prompt of prompts) {
          try {
            const admitted = await this.restorePrompt(library, prompt);
            report.imported(admitted, restored.has(admitted.id));
            restored.add(admitted.id);
          } catch (error) {
            if (!(error instanceof AdmissionRefusedError)) {
              throw error;
            }
            report.refused(prompt, error);
          }
        }
      } catch (error) {
        throw this.handleStorageError(error);
      }
    }));
  }

  /** The Library a restore starts from (RestoringLibrary), read and measured once. Caller holds CATEGORIES and PROMPTS. */
  private async readRestoringLibrary(): Promise<RestoringLibrary> {
    const { prompts, listed, readBack } = await this.readPromptsToWrite();
    // Raw: the upgrade pass keeps malformed entries (null, no name), which a restore skips and
    // writes back as they are
    const categories = await this.readStored(this.STORAGE_KEYS.CATEGORIES);
    return { prompts, listed, readBack, categories, size: storedSize(prompts) };
  }

  /**
   * Restores one Prompt of a Backup into `library`, which it updates once the write is done: the
   * Library's Prompt with the same id, as Chrome stores it (asStored), is replaced, else the Prompt is
   * added under that id. Caller holds CATEGORIES and PROMPTS. Nothing is written, and `library` is left
   * as it was, when it throws.
   */
  private async restorePrompt(library: RestoringLibrary, prompt: Prompt): Promise<Prompt> {
    // The Backup's id as Chrome stores it (asStored): the Library's copy of the Prompt is found by it
    const restoring = typeof prompt.id === 'string' ? { ...prompt, id: asStored(prompt.id) } : prompt;
    const existing = library.prompts.find(p => p.id === restoring.id);

    // A Backup saved before usage tracking has no usage fields: the Prompt it replaces keeps its
    // own, and the Backup's values win wherever it has them (as `{ ...existing, ...prompt }` did).
    const merged = existing ? { ...existing, ...restoring } : restoring;

    // The Library may spell the Prompt's Category differently (`Work` for `work`): the Prompt takes
    // the stored spelling. The default Category is written only when the Prompt names it and it is
    // missing (below).
    const incoming = readPrompt(
      typeof merged.category === 'string'
        ? { ...merged, category: matchStoredCategory(merged.category, library.categories) }
        : merged
    );
    if (!incoming) {
      throw refusal('Cannot import: the Prompt is missing its id, title or content');
    }

    const existingIndex = library.prompts.findIndex(p => p.id === incoming.id);
    const replacing = existingIndex >= 0;

    // Admission: the same rules as every other route, before any size or quota estimate.
    const admission = admitRestored(incoming, Date.now(), { replacing });
    if (!admission.ok) {
      throw new AdmissionRefusedError(admission.errors);
    }
    const admitted = admission.prompt;

    // A Category that neither the Backup nor the Library has is created from the name the
    // Prompt gives it, already admitted with the Prompt, so every Prompt names an existing
    // Category (ADR-001). Without a colour, like the default Category.
    const categories: unknown[] = Array.isArray(library.categories) ? library.categories : [];
    // Names compared as Chrome stores them (asStored): the Library's copy of a name that holds a lone
    // surrogate is met, and not made again beside it
    const storedName = asStored(admitted.category);
    const named = (entry: unknown): boolean => isCategory(entry) && asStored(entry.name) === storedName;
    const created: Category | undefined = categories.some(named)
      ? undefined
      : { id: uuidv4(), name: admitted.category };
    // The default Category stays first, as readCategoriesWithDefault writes it
    const withCreated = created && (created.name === DEFAULT_CATEGORY ? [created, ...categories] : [...categories, created]);
    // The quota counts what each stored key gains (My-Prompt-Manager-0trg, My-Prompt-Manager-7cnp). The
    // list of Categories, measured whole as it is short, gains the Category and the comma before it when
    // it holds entries, Categories or not; a value that is not a list, or no key, becomes the list
    const createdSize = withCreated
      ? keyBytes(this.STORAGE_KEYS.CATEGORIES, withCreated) - keyBytes(this.STORAGE_KEYS.CATEGORIES, library.categories)
      : 0;
    const admittedSize = storedSize(admitted);

    let prompts: StoredPrompt[];
    let size: number;
    let added: number;
    if (replacing) {
      // Update existing prompt - check the cap if size is increasing
      const sizeDelta = admittedSize - storedSize(library.prompts[existingIndex]);
      prompts = library.prompts.map((stored, index) => (index === existingIndex ? admitted : stored));
      size = library.size + sizeDelta;
      if (sizeDelta > 0) {
        this.checkLibraryCap(size);
      }
      added = sizeDelta;
    } else {
      // Add new prompt - check the cap for the Library with it. The stored list of Prompts gains the
      // Prompt, and a comma unless the list is empty. Besides the Library's Prompts, it can hold
      // entries that are not readable, which the write keeps after the Prompt
      prompts = [...library.prompts, admitted];
      size = storedSizeWithEntry(library.size, library.prompts.length, admittedSize);
      this.checkLibraryCap(size);
      added = admittedSize + (library.listed ? 1 : 0);
    }
    // The batch's first write also puts back the stored Prompts as read (promptsReadBack)
    await this.checkQuotaForGrowth(library.readBack + added + createdSize);

    if (withCreated) {
      await this.writeCategoriesAndPrompts(withCreated, prompts);
      library.categories = withCreated;
    } else {
      await this.writePrompts(prompts);
    }
    library.prompts = prompts;
    library.listed = true;
    library.readBack = 0;
    library.size = size;
    return admitted;
  }

  importCategory(incoming: Category): Promise<Category> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, async () => {
      try {
        // Admission: the name is admitted like every other Category name. A Category from a Backup
        // may have no id (or not a string one); it is given one, so none is ever stored without. Its
        // id and its name are matched as Chrome stores them (asStored, categoryStoredAs). A colour
        // that is not a hex colour, by the same test as importData's, is dropped, not refused.
        const { color, ...rest } = incoming;
        const category: Category = {
          ...rest,
          id: typeof incoming.id === 'string' ? asStored(incoming.id) : uuidv4(),
          name: this.admitCategoryName(incoming.name),
          ...(typeof color === 'string' && (color === '' || isValidHexColor(color)) && { color })
        };

        const storedCategories = await this.readCategoriesWithDefault();
        const byId = categoryWithId(storedCategories, category.id);

        if (byId) {
          // The Backup names a stored Category by id. It never renames the default Category, and
          // never renames a Category into another's name (ignoring case): then the stored name stays
          // and only the other fields (colour) come from the Backup, as when its name is the stored
          // one as Chrome stores it. A rename it does apply moves the Prompts with it, in one atomic
          // write, under the same locks as updateCategory.
          const { index: existingIndex, category: existing } = byId;
          const taken = categoryStoredAs(storedCategories, category.name, existingIndex) !== undefined;
          const unchanged = asStored(category.name) === asStored(existing.name);
          const updatedCategory: Category = {
            ...category,
            name: existing.name === DEFAULT_CATEGORY || taken || unchanged ? existing.name : category.name
          };
          const updatedCategories = replacedAt(storedCategories, existingIndex, updatedCategory);

          if (updatedCategory.name === existing.name) {
            await this.checkQuotaForGrowth(categoriesGrowth(storedCategories, updatedCategories));
            await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
            return updatedCategory;
          }

          return await this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
            const { prompts, readBack } = await this.readPromptsToWrite();
            // Re-pointing is not an edit: timestamps and usage stay
            const movedPrompts = prompts.map(prompt =>
              prompt.category === existing.name ? repointPrompt(prompt, updatedCategory.name) : prompt
            );
            await this.checkQuotaForGrowth(
              categoriesGrowth(storedCategories, updatedCategories) + promptsGrowth(prompts, movedPrompts) + readBack
            );
            await this.writeCategoriesAndPrompts(updatedCategories, movedPrompts);
            return updatedCategory;
          });
        } else {
          // Check for duplicate names (on the admitted name, as Chrome stores it) before adding new category
          const byName = categoryStoredAs(storedCategories, category.name);

          if (byName) {
            // First wins: the stored Category keeps its id and its name (names are unique ignoring
            // case, and the Library's Prompts name the stored spelling), and takes the other fields
            // (colour) from the Backup. importPrompts snaps the Backup's Prompts to the stored spelling.
            const { index, category: existing } = byName;
            const updatedCategory: Category = { ...category, id: existing.id, name: existing.name };
            const updatedCategories = replacedAt(storedCategories, index, updatedCategory);
            await this.checkQuotaForGrowth(categoriesGrowth(storedCategories, updatedCategories));
            await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
            return updatedCategory;
          } else {
            // Add new category
            const updatedCategories = [...storedCategories, category];
            await this.checkQuotaForGrowth(categoriesGrowth(storedCategories, updatedCategories));
            await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
            return category;
          }
        }
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * The Library's Categories, the default Category among them but when storage refused to write it (below). A
   * stored entry that is not a Category is skipped, and a stored value that is not a list reads as no Categories
   * (readCategories), so a malformed store neither fails the read nor reaches the render. When the
   * default Category is not stored (a fresh store, or a by-id rename), a Category carries the id of
   * one before it (categoriesSharingAnId), or bears the very name of one before it
   * (categoriesNamedAsOneBefore), the list is written as readCategoriesWithDefault()
   * mends it, under the CATEGORIES lock, after reading the list again inside it, so the write cannot
   * put back a list read before another context's Category write. When Chrome refuses that write at
   * QUOTA_BYTES, the read returns the Categories as stored, without the default Category, or with two of one
   * name, which render as they are, and does not fail; but two Categories that share an id, which a screen
   * keys by id, make it refused, as before the repair. A writer, which reads through
   * readCategoriesWithDefault(), is refused, as the list it would write follows a repair that is not stored.
   * Never call it while holding CATEGORIES (the locks are not reentrant): a locked writer reads through
   * readCategoriesWithDefault().
   */
  async getCategories(): Promise<Category[]> {
    try {
      const categories = readCategories(await this.getStorageData<unknown>(this.STORAGE_KEYS.CATEGORIES));
      if (
        categories.some(c => c.name === DEFAULT_CATEGORY) &&
        categoriesSharingAnId(categories).length === 0 &&
        categoriesNamedAsOneBefore(categories).size === 0
      ) {
        return categories;
      }
      return await this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, async () => {
        const stored = await this.getStorageData<unknown>(this.STORAGE_KEYS.CATEGORIES);
        try {
          return readCategories(await this.readCategoriesWithDefault());
        } catch (error) {
          // Chrome can refuse the repair at QUOTA_BYTES (the default Category and a new id add bytes). Without
          // the default Category, or with two of one name, the Categories render as stored: the read returns
          // them. Two that share an id do not (a screen keys them by id), so the read is refused, as before
          // the repair (review round 2 of My-Prompt-Manager-3dh7)
          const categories = readCategories(stored);
          if (categoriesSharingAnId(categories).length > 0) {
            throw error;
          }
          Logger.warn('Categories read as stored: storage refused their repair', {
            component: 'StorageManager',
            reason: toError(error).message
          });
          return categories;
        }
      });
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  /**
   * The stored entries under the categories key, writing the default Category first when it is
   * absent, merging each Category that bears the very name of one before it into that first one
   * (withoutRepeatedNames, My-Prompt-Manager-3dh7: the first keeps its id, its color and its place, the
   * later one goes, and no Prompt changes, as each names the first already), and a new id to each
   * Category that carries the id of one before it, which only a hand edit leaves (withOwnIds,
   * My-Prompt-Manager-szi4), as a restore gives a Backup's Categories one (categoriesToRestore).
   * All of it in one write. Caller holds CATEGORIES. They are returned and written as they are, in
   * their order, with the default Category before them: an entry that is not a Category is kept, as
   * the upgrade pass, addPacks and importPrompts keep one; a stored value that is not a list holds
   * none, and is written over. The first Category with an id
   * keeps it, so a writer finds by it the Category it found before, and a Category given a new id
   * keeps every other field and its place: its Prompts name it, not its id. The writers find and
   * compare among them only the Categories (categoryWithId, categoryNamed) and write the other
   * entries back as they are, in their place. The default Category, the merge and the new ids are
   * written without a quota check: a read must not fail (docs/SERVICES_AND_HOOKS.md, quota). A writer
   * measures what it adds from the list returned, which is the one stored.
   */
  private async readCategoriesWithDefault(): Promise<unknown[]> {
    const stored = await this.getStorageData<unknown>(this.STORAGE_KEYS.CATEGORIES);
    const entries: unknown[] = Array.isArray(stored) ? stored : [];
    const hasDefault = entries.some(entry => isCategory(entry) && entry.name === DEFAULT_CATEGORY);
    // Two Categories of the very same name are one: the first stays (My-Prompt-Manager-3dh7)
    const merged = withoutRepeatedNames(entries);
    if (hasDefault && merged === entries && categoriesSharingAnId(entries).length === 0) {
      return entries;
    }
    const mended = withOwnIds(merged);
    const written = hasDefault ? mended : [{ id: uuidv4(), name: DEFAULT_CATEGORY } satisfies Category, ...mended];
    await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, written);
    return written;
  }

  updateCategory(id: string, updates: Partial<Omit<Category, 'id'>>): Promise<Category> {
    // Lock CATEGORIES first (always modified), then PROMPTS if name changes
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, async () => {
      try {
        const storedCategories = await this.readCategoriesWithDefault();
        const byId = categoryWithId(storedCategories, id);

        if (!byId) {
          throw refusal(`Category with id ${id} not found`);
        }

        const { index: categoryIndex, category: oldCategory } = byId;

        // Admission: a new name is admitted like every other Category name
        const name = updates.name === undefined ? undefined : this.admitCategoryName(updates.name);

        // Check for duplicate names (excluding current category), on the admitted name
        if (name !== undefined && categoryNamed(storedCategories, name, categoryIndex)) {
          throw refusal(`Category with name "${name}" already exists`);
        }

        const updatedCategory: Category = {
          ...oldCategory,
          ...updates,
          ...(name === undefined ? {} : { name })
        };

        const updatedCategories = replacedAt(storedCategories, categoryIndex, updatedCategory);

        // If the category name changed, also lock PROMPTS to update references
        if (name !== undefined && name !== oldCategory.name) {
          return await this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
            const { prompts, readBack } = await this.readPromptsToWrite();
            const updatedPrompts = this.moveCategoryPrompts(prompts, oldCategory.name, name);

            // A longer name lengthens the Category and each of its Prompts, which also take the time of
            // the rename, counted as Chrome writes it. The write puts back the other Prompts as read
            await this.checkQuotaForGrowth(
              categoriesGrowth(storedCategories, updatedCategories) + promptsGrowth(prompts, updatedPrompts) + readBack
            );
            // Update both categories and prompts atomically with both locks held
            await this.writeCategoriesAndPrompts(updatedCategories, updatedPrompts);

            return updatedCategory;
          });
        } else {
          // Only update categories if name hasn't changed (no need for PROMPTS lock)
          await this.checkQuotaForGrowth(categoriesGrowth(storedCategories, updatedCategories));
          await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
          return updatedCategory;
        }
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * Deletes a Category and moves its Prompts to the default Category, in one atomic write. Resolves
   * to what it changed, which restoreCategory takes to undo the deletion. Not checked against the
   * quota, even when the Prompts, taking a longer name, add more bytes than the Category frees: a
   * deletion is how the user makes room. A Prompt's Category name grows by 13 bytes at most,
   * Uncategorized over a Category named "", which a hand edit or an earlier Release can leave stored
   * (12 at most over a name of one character), and its updatedAt takes the time of the deletion,
   * which Chrome writes in 18 bytes at most, as many more than the time it replaces as that one is
   * shorter (docs/SERVICES_AND_HOOKS.md, quota).
   */
  deleteCategory(id: string): Promise<DeletedCategory> {
    // Lock CATEGORIES first (always modified), then PROMPTS
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, async () => {
      try {
        const storedCategories = await this.readCategoriesWithDefault();
        const byId = categoryWithId(storedCategories, id);

        if (!byId) {
          throw refusal(`Category with id ${id} not found`);
        }

        // Its place among the stored entries, where restoreCategory puts it back
        const { index, category: categoryToDelete } = byId;

        // Prevent deletion of default category
        if (categoryToDelete.name === DEFAULT_CATEGORY) {
          throw refusal('Cannot delete the default category');
        }

        // That Category alone: every other stored entry stays, an entry that carries the same id included
        const filteredCategories = storedCategories.filter((_, at) => at !== index);

        // The other Categories that hold the name the Undo gives back, ignoring case, under the names they
        // have now (undoneInto)
        const readmitted = readmitCategoryName(categoryToDelete.name);
        const namesakes = readmitted.ok
          ? categoriesNamed(storedCategories, readmitted.text, index).map(({ category }) => ({ id: category.id, name: category.name }))
          : [];

        return await this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
          const prompts = readPrompts(await this.readPromptsWithOwnIds());
          const inCategory = prompts.filter(p => p.category === categoryToDelete.name);

          if (inCategory.length === 0) {
            await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, filteredCategories);
            return mintDeleted({ category: categoryToDelete, index, movedPrompts: [], namesakes });
          }

          const updatedPrompts = this.moveCategoryPrompts(prompts, categoryToDelete.name, DEFAULT_CATEGORY);
          const movedAt = new Map(updatedPrompts.map(p => [p.id, p.updatedAt]));

          // Update both categories and prompts atomically with both locks held
          await this.writeCategoriesAndPrompts(filteredCategories, updatedPrompts);

          return mintDeleted({
            category: categoryToDelete,
            index,
            movedPrompts: inCategory.map(p => ({ id: p.id, updatedAt: p.updatedAt, movedAt: movedAt.get(p.id) ?? p.updatedAt })),
            namesakes
          });
        });
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * Undoes a deletion: puts the Category back at its place, with its id and colour, and moves back
   * the Prompts the deletion moved that are still in the default Category. Restoring is a route of
   * Admission, so the name is admitted again, as the upgrade pass admits a stored name
   * (readmitCategoryName): one over the limit, or one stored as "", which a hand edit or an earlier
   * Release can leave, comes back as it was (My-Prompt-Manager-1d9p); one that cleaning empties is
   * refused, its Prompts staying in the default Category. A Prompt not edited since the move gets back
   * its last edit from before the move.
   *
   * Where other Categories hold the name, ignoring case, each as it was at the deletion, the Undo does
   * what the upgrade pass would have done with them in the Library as it was before the deletion, but for
   * a tie-break (undoneInto, My-Prompt-Manager-7aim): the Category comes back beside a pair it made with
   * one of them, or its Prompts go into the one that holds the name, which the Undo resolves to, and the
   * Category does not come back. A name taken since the deletion, by a Category made or renamed since, the
   * deleted one's own pair included, is refused. Only the Categories in the Library at the Undo count: a
   * namesake deleted since, from another window, does not.
   */
  restoreCategory(deleted: DeletedCategory): Promise<Category> {
    // CATEGORIES before PROMPTS (lock order)
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () => this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const storedCategories = await this.readCategoriesWithDefault();
        const admission = readmitCategoryName(deleted.category.name);
        if (!admission.ok) {
          throw new AdmissionRefusedError(admission.errors);
        }
        const name = admission.text;

        if (categoryWithId(storedCategories, deleted.category.id)) {
          throw refusal(`Category "${name}" is already in the Library`);
        }

        // The Category the Prompts go back to: the deleted one, put back at its place, or, merged, the one
        // that holds its name, the Categories staying as they are
        const into = undoneInto(storedCategories, deleted, name);
        const back: Category = into ?? { ...deleted.category, name };
        const updatedCategories = [...storedCategories];
        if (into === undefined) {
          updatedCategories.splice(Math.min(deleted.index, updatedCategories.length), 0, back);
        }

        const moved = new Map(deleted.movedPrompts.map(m => [m.id, m]));
        const prompts = readPrompts(await this.readPromptsWithOwnIds());
        let returned = 0;
        const updatedPrompts = prompts.map(prompt => {
          const move = moved.get(prompt.id);
          if (!move || prompt.category !== DEFAULT_CATEGORY) {
            return prompt;
          }
          returned += 1;
          return prompt.updatedAt === move.movedAt
            ? returnPrompt(prompt, back.name, move.updatedAt)
            : repointPrompt(prompt, back.name);
        });

        // Not checked against the quota: the Undo adds back what the deletion freed moments before (more
        // only if a Prompt it moved was moved elsewhere or deleted, or was edited, meanwhile, from another
        // window: the Undo puts back only the Prompts still in the default Category, so what the deletion
        // added to one moved elsewhere or deleted stays, and gives an edited one back its Category name but
        // not its time (repointPrompt), so what the deletion's time added to it stays), and a refusal would
        // lose the Category: past 98% creating it is refused, so no Prompt could go back to it. Merged, it
        // puts back no Category, and each Prompt takes the name of the Category that holds the deleted
        // one's, cleaned, ignoring case: fewer bytes than the deleted name, which cleaning shortened, but
        // where the two differ in case by a letter Chrome writes in more bytes, as the Kelvin sign (3 bytes)
        // for k (docs/SERVICES_AND_HOOKS.md, quota)
        if (returned === 0) {
          await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
        } else {
          await this.writeCategoriesAndPrompts(updatedCategories, updatedPrompts);
        }
        return back;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    }));
  }

  /**
   * Adds the Packs the Welcome's last step chose (CONTEXT.md, Pack), a route of Admission: each Prompt
   * is admitted as a new Prompt and each Pack's name as a Category name. A Prompt whose content the
   * Library or an earlier Prompt of the Packs already has is skipped, so the same Packs added again
   * add nothing. A Pack's Prompts go into the Category with its name ignoring case, as the Library
   * spells it, else into one created with the Pack's color, when at least one of them is added.
   *
   * All or nothing: a refused Prompt or Pack name, the Prompt limit, the Library cap or the quota
   * refuses the whole add before anything is written. Otherwise the Categories and the Prompts are
   * written in one set, the default Category among them when it is missing; nothing is written when
   * every Prompt is skipped. CATEGORIES then PROMPTS.
   */
  addPacks(packs: readonly PromptPack[]): Promise<AddPacksResult> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () => this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        // Raw, as importPrompts reads them: an entry that is not a Category is written back as it is
        const storedCategories = await this.readStored(this.STORAGE_KEYS.CATEGORIES);
        const { prompts: existingPrompts, listed, readBack } = await this.readPromptsToWrite();
        const plan = this.planPacks(packs, Array.isArray(storedCategories) ? storedCategories : [], existingPrompts);
        const result: AddPacksResult = {
          added: plan.prompts.length,
          skipped: plan.skipped,
          packNames: [...plan.packNames]
        };

        if (plan.prompts.length > 0) {
          const updatedPrompts = [...existingPrompts, ...plan.prompts];

          // HARD LIMITS, as savePrompt checks them, for every Prompt added at once
          if (updatedPrompts.length > this.STORAGE_LIMITS.MAX_PROMPTS) {
            throw new StorageError({
              message: `Maximum prompt limit reached (${String(this.STORAGE_LIMITS.MAX_PROMPTS)}). Please delete old prompts.`,
              type: 'STORAGE_QUOTA_EXCEEDED',
              details: {
                current: existingPrompts.length,
                adding: plan.prompts.length,
                max: this.STORAGE_LIMITS.MAX_PROMPTS
              }
            });
          }
          this.checkLibraryCap(storedSize(updatedPrompts));
          // The quota counts what each stored key gains (My-Prompt-Manager-7cnp). The list of Prompts gains
          // the new ones, stored as one list less its brackets, and a comma before the first unless it is
          // empty, and the write puts back the others as read. The list of Categories, short, is measured
          // whole, the default Category in it when it is missing
          const promptsAdded = readBack + storedSize(plan.prompts) - '[]'.length + (listed ? 1 : 0);
          const categoriesAdded =
            keyBytes(this.STORAGE_KEYS.CATEGORIES, plan.categories) - keyBytes(this.STORAGE_KEYS.CATEGORIES, storedCategories);
          await this.checkQuotaForGrowth(promptsAdded + categoriesAdded);

          await this.writeCategoriesAndPrompts(plan.categories, updatedPrompts);
        }

        Logger.info('Packs added to the Library', { component: 'StorageManager', ...result });
        return result;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    }));
  }

  /**
   * Plans addPacks, Pack after Pack, without writing. `categories` are the stored ones, raw; when the
   * default Category is not among them it is planned first, as readCategoriesWithDefault writes it.
   */
  private planPacks(
    packs: readonly PromptPack[],
    categories: readonly unknown[],
    prompts: readonly StoredPrompt[]
  ): PackPlan {
    const now = Date.now();
    const defaultCategory: Category[] = categories.some(entry => isCategory(entry) && entry.name === DEFAULT_CATEGORY)
      ? []
      : [{ id: uuidv4(), name: DEFAULT_CATEGORY }];

    const planPack = (plan: PackPlan, pack: PromptPack): PackPlan => {
      const packName = this.admitCategoryName(pack.name);
      // The Library's spelling of the name, ignoring case, else the Pack's (Category names are unique ignoring case)
      const category = matchStoredCategory(packName, plan.categories);

      const admitted = pack.prompts.map(({ title, content }) => {
        const admission = admitNew({ title, content, category }, { id: uuidv4(), now });
        if (!admission.ok) {
          throw new AdmissionRefusedError(admission.errors);
        }
        return admission.prompt;
      });
      const added = admitted.filter((prompt, index) =>
        !plan.contents.has(contentKey(prompt)) &&
        admitted.findIndex(other => contentKey(other) === contentKey(prompt)) === index
      );
      const skipped = plan.skipped + admitted.length - added.length;

      if (added.length === 0) {
        return { ...plan, skipped };
      }

      const created: Category[] = plan.categories.some(entry => isCategory(entry) && entry.name === category)
        ? []
        : [{ id: uuidv4(), name: category, ...(isValidHexColor(pack.color) && { color: pack.color }) }];

      return {
        categories: [...plan.categories, ...created],
        created: [...plan.created, ...created],
        prompts: [...plan.prompts, ...added],
        contents: new Set([...plan.contents, ...added.map(contentKey)]),
        skipped,
        packNames: [...plan.packNames, packName]
      };
    };

    return packs.reduce(planPack, {
      categories: [...defaultCategory, ...categories],
      created: defaultCategory,
      prompts: [],
      contents: new Set(prompts.map(contentKey)),
      skipped: 0,
      packNames: []
    });
  }

  /**
   * The upgrade pass (ADR-001, "Existing data"): cleans stored Prompts, Category names
   * and the default Category of Hidden characters. It works on the raw stored values, so it never
   * refuses, shortens or drops a Prompt, including a malformed one or one already over the
   * limits, and never trims Prompt text; it trims the labels that Admission trims (Category
   * names, a Prompt's category, the default Category). The only Categories it drops are later
   * ones whose name becomes the same as an earlier one's once cleaned, ones whose name
   * becomes empty, and later ones that bear the very name of an earlier one, merged before the cleaning,
   * as the read merges them, and again after it (withoutRepeatedNames, My-Prompt-Manager-3dh7); every
   * Prompt, and the default Category, that named a dropped Category is re-pointed to the kept one (the default Category for an emptied name)
   * in the same write, a Prompt of the very same name already naming it. A
   * stored Prompt with a title and content but no id is given one, and a Prompt that carries the id
   * of one before it a new one (renewSharedIds, My-Prompt-Manager-3dh7). It writes nothing when there is
   * nothing to clean, and every key that changed in one atomic
   * write. Safe to run any number of times.
   */
  upgradeStoredData(): Promise<{ promptsChanged: boolean; categoriesChanged: boolean }> {
    // Same lock order as updateCategory, CATEGORIES then PROMPTS, with SETTINGS last
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () =>
      this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, () =>
        this.mutex.withLock(this.STORAGE_KEYS.SETTINGS, async () => {
          try {
            // Raw values: getPrompts drops malformed entries and getCategories may write the default Category
            // Two Categories of the very same name are one, the first staying, as the read merges them
            // (My-Prompt-Manager-3dh7): their Prompts name it already, so nothing is re-pointed. Merged before
            // the cleaning, so the cleaning finds what it finds after a read, and keeps the Category the read
            // keeps; and again once cleaned, should the cleaning keep two that it makes the very same
            const storedCategories = await this.getStorageData<unknown>(this.STORAGE_KEYS.CATEGORIES);
            const firstOfEachName = Array.isArray(storedCategories) ? withoutRepeatedNames(storedCategories) : storedCategories;
            const scrubbedCategories = scrubStoredCategories(firstOfEachName);
            const mergedCategories = withoutRepeatedNames(scrubbedCategories.entries);
            const categories = {
              ...scrubbedCategories,
              entries: mergedCategories,
              changed:
                scrubbedCategories.changed || firstOfEachName !== storedCategories || mergedCategories !== scrubbedCategories.entries
            };
            const scrubbed = scrubStored(await this.getStorageData<unknown>(this.STORAGE_KEYS.PROMPTS), categories.renames);
            // A Prompt stored without an id is hidden and cannot be edited or deleted: it is given one
            const identified = identifyStored(scrubbed.entries, uuidv4);
            // A Prompt that carries the id of one before it cannot be edited or deleted apart from it: it
            // is given one of its own, as the read gives it (My-Prompt-Manager-3dh7)
            const renewed = renewSharedIds(identified.entries, uuidv4);
            const prompts = { entries: renewed.entries, changed: scrubbed.changed || identified.changed || renewed.changed };
            const settings = scrubStoredSettings(
              await this.getStorageData<unknown>(this.STORAGE_KEYS.SETTINGS),
              categories.renames
            );

            if (prompts.changed || categories.changed || settings.changed) {
              await this.writeScrubbed({
                prompts: prompts.changed ? prompts.entries : undefined,
                categories: categories.changed ? categories.entries : undefined,
                settings: settings.changed ? settings.settings : undefined
              });
            }

            return { promptsChanged: prompts.changed, categoriesChanged: categories.changed };
          } catch (error) {
            throw this.handleStorageError(error);
          }
        })
      )
    );
  }

  // Settings operations
  async getSettings(): Promise<Settings> {
    try {
      const settings = await this.getStorageData<Settings>(this.STORAGE_KEYS.SETTINGS);
      return settings || DEFAULT_SETTINGS;
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  updateSettings(updates: Partial<Settings>): Promise<Settings> {
    return this.mutex.withLock(this.STORAGE_KEYS.SETTINGS, async () => {
      try {
        const currentSettings = await this.getSettings();
        const updatedSettings = { ...currentSettings, ...updates };

        await this.setStorageData(this.STORAGE_KEYS.SETTINGS, updatedSettings);
        return updatedSettings;
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  // Utility methods
  async getAllData(): Promise<StorageData> {
    try {
      const [prompts, categories, settings] = await Promise.all([
        this.getPrompts(),
        this.getCategories(),
        this.getSettings()
      ]);

      return { prompts, categories, settings };
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  /**
   * Runs an operation under every lock of the stored data, in the documented order
   * (docs/SERVICES_AND_HOOKS.md, locks), so a locked write from another context lands either
   * before it or after it, never in the middle of it. Clear All Data and Reset Data only: no other
   * operation needs them all.
   */
  private withEveryLock<T>(operation: () => Promise<T>): Promise<T> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () =>
      this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, () =>
        this.mutex.withLock(this.STORAGE_KEYS.SETTINGS, () =>
          // Last, after SETTINGS: an insertion recorded in the usage history, a change of the Site
          // settings, an icon placement repair, or a write of the What's new record or of the
          // Welcome record (those two locks innermost, in that order), waiting in another context,
          // is applied to the cleared store and cannot write the old ones back
          withUsageHistoryLock(() =>
            withSiteSettingsLock(() =>
              withIconPlacementRepairsLock(() =>
                withKeptRecordLocks(operation)
              )
            )
          )
        )
      )
    );
  }

  /**
   * Clear All Data: empties chrome.storage but for the What's new record (the Release of the first
   * install and the Last seen Release, kept so What's new does not come back) and the Welcome
   * record (kept so the Welcome never comes back), under every lock, in the documented order, so a
   * locked write from another context lands either before the clear (and is cleared) or after it
   * (on an emptied store), never in the middle of it.
   */
  clearAllData(): Promise<void> {
    return this.withEveryLock(async () => {
      try {
        await clearStorageKeepingRecords();
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * Reset Data, the way out of the error screen (src/components/ErrorBoundary.tsx): Clear All Data,
   * under the same locks. When the records cannot be kept (storage cannot be read, or the other
   * keys cannot be removed), it empties storage whole, the two records included, still under the
   * locks: emptying storage is what the button is for.
   */
  resetData(): Promise<void> {
    return this.withEveryLock(async () => {
      try {
        await clearStorageKeepingRecords();
      } catch (error) {
        Logger.error('Could not keep the What\'s new and Welcome records while resetting data', toError(error), {
          component: 'StorageManager'
        });
        try {
          await chrome.storage.local.clear();
        } catch (clearError) {
          throw this.handleStorageError(clearError);
        }
      }
    });
  }

  async getStorageUsage(): Promise<{ used: number; total: number }> {
    try {
      const usage = await chrome.storage.local.getBytesInUse();
      const quota = chrome.storage.local.QUOTA_BYTES;

      return {
        used: usage,
        total: quota
      };
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  async getStorageUsageWithWarnings(): Promise<{
    used: number;
    total: number;
    percentage: number;
    warningLevel: StorageWarningLevel;
  }> {
    try {
      const usage = await chrome.storage.local.getBytesInUse();
      const quota = chrome.storage.local.QUOTA_BYTES;
      const percentage = (usage / quota) * 100;
      const warningLevel = storageWarningLevel(usage, quota);

      return {
        used: usage,
        total: quota,
        percentage,
        warningLevel
      };
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  async exportData(): Promise<string> {
    try {
      const data = await this.getAllData();
      return JSON.stringify(data, null, 2);
    } catch (error) {
      throw this.handleStorageError(error);
    }
  }

  // Private helper methods

  private async getStorageData<T>(key: string): Promise<T | null> {
    const value = await this.readStored(key);
    return value !== undefined ? (value as T) : null;
  }

  /** The value stored under `key`, as it is: `undefined` when the key is absent, `null` when it holds null. */
  private async readStored(key: string): Promise<unknown> {
    await ensureStorageAvailable();
    const result = await chrome.storage.local.get([key]);
    return result[key];
  }

  /**
   * The value stored under the prompts key, raw, every reader under the PROMPTS lock reading the Prompts
   * through it: as stored, but for a new id given to each Prompt that carries the id of one before it, ids
   * compared as stored, the first keeping it (renewSharedIds, My-Prompt-Manager-3dh7), written at once.
   * Every writer then finds by an id the Prompt the screen shows under it, and the other keeps every other
   * field, its text Verbatim, and its place. The write changes nothing else: it puts the entries back as they
   * are stored, the entries that are not readable Prompts in their places, and gives no Prompt its usage
   * fields (writeScrubbed). Without a quota check, as a read must not fail (docs/SERVICES_AND_HOOKS.md,
   * quota). Nothing is written when no two Prompts share an id. Caller holds PROMPTS.
   *
   * A new id adds bytes, so Chrome can refuse the write at QUOTA_BYTES: the Prompts are then returned as
   * stored, their ids shared, as before the repair. The read does not fail, so the Library still opens and a
   * Prompt can be deleted to free room, and no caller is handed an id that is not stored, which a writer,
   * reading again, would not find. The next read tries the repair again.
   */
  private async readPromptsWithOwnIds(): Promise<unknown> {
    const stored = await this.readStored(this.STORAGE_KEYS.PROMPTS);
    if (!Array.isArray(stored)) {
      return stored;
    }
    const renewed = renewSharedIds(stored, uuidv4);
    if (!renewed.changed) {
      return stored;
    }
    try {
      await this.writeScrubbed({ prompts: renewed.entries, categories: undefined, settings: undefined });
    } catch (error) {
      Logger.warn('Prompts that share an id kept it: storage refused their new ids', {
        component: 'StorageManager',
        reason: toError(error).message
      });
      return stored;
    }
    return renewed.entries;
  }

  /**
   * The stored Prompts as a checked writer reads them (PromptsToWrite): raw, so its quota check counts
   * what its write puts back besides its own change (promptsReadBack), each with an id of its own
   * (readPromptsWithOwnIds). Caller holds PROMPTS.
   */
  private async readPromptsToWrite(): Promise<PromptsToWrite> {
    const stored = await this.readPromptsWithOwnIds();
    return {
      prompts: readPrompts(stored),
      listed: Array.isArray(stored) && stored.length > 0,
      readBack: promptsReadBack(stored)
    };
  }

  /**
   * Writes the prompts key, as writeCategoriesAndPrompts does beside the Categories: the two are its
   * only writers but the upgrade pass's writeScrubbed. It accepts only values produced by the
   * Admission module, so a route that skips Admission does not compile. The stored entries
   * that are not readable Prompts (malformed ones, which the upgrade pass keeps) are written
   * back after them as they are: every caller read only the readable ones, and a write must
   * not drop what it could not read. Callers hold the PROMPTS lock.
   */
  private async writePrompts(prompts: readonly StoredPrompt[]): Promise<void> {
    await chrome.storage.local.set({ [STORAGE_KEYS.PROMPTS]: await this.withUnreadable(prompts) });
  }

  /** The Prompts to write, followed by the stored entries that are not readable Prompts, as they are. */
  private async withUnreadable(prompts: readonly StoredPrompt[]): Promise<unknown[]> {
    const stored = await this.getStorageData<unknown>(STORAGE_KEYS.PROMPTS);
    const unreadable = Array.isArray(stored) ? stored.filter(entry => readPrompt(entry) === null) : [];
    return [...prompts, ...unreadable];
  }

  /**
   * The single exception to "the prompts key is only written through writePrompts or
   * writeCategoriesAndPrompts", used only by upgradeStoredData and by readPromptsWithOwnIds, the
   * read's new ids for Prompts that share one. Both work on raw entries, change no Prompt's text, and
   * must keep the ones that are not StoredPrompts (malformed, or already over the limits) rather than
   * drop them, each in its place.
   * Writes only the keys given (`undefined` means the key is left alone), in one atomic set.
   */
  private async writeScrubbed(scrubbed: {
    prompts: readonly unknown[] | undefined;
    categories: readonly unknown[] | undefined;
    settings: unknown;
  }): Promise<void> {
    await ensureStorageAvailable();
    await chrome.storage.local.set({
      ...(scrubbed.prompts && { [STORAGE_KEYS.PROMPTS]: scrubbed.prompts }),
      ...(scrubbed.categories && { [STORAGE_KEYS.CATEGORIES]: scrubbed.categories }),
      ...(scrubbed.settings !== undefined && { [STORAGE_KEYS.SETTINGS]: scrubbed.settings })
    });
  }

  /**
   * Writes categories and prompts together (one atomic set), prompts typed as above. The categories
   * may hold the malformed entries the upgrade pass keeps, written back as they are, and the stored
   * Prompt entries that are not readable are kept as writePrompts keeps them.
   */
  private async writeCategoriesAndPrompts(
    categories: readonly unknown[],
    prompts: readonly StoredPrompt[]
  ): Promise<void> {
    await chrome.storage.local.set({
      [STORAGE_KEYS.CATEGORIES]: categories,
      [STORAGE_KEYS.PROMPTS]: await this.withUnreadable(prompts)
    });
  }

  private async setStorageData(key: NonPromptStorageKey, data: unknown): Promise<void> {
    await ensureStorageAvailable();
    await chrome.storage.local.set({ [key]: data });
  }

  /**
   * HARD LIMIT: refuse a write that takes the Prompts past MAX_TOTAL_SIZE, in the bytes Chrome will store
   *
   * @param totalSize The bytes the Prompts will take as they will be written, `storedSize(prompts)`
   * @throws StorageError if they would pass the cap
   */
  private checkLibraryCap(totalSize: number): void {
    if (totalSize > this.STORAGE_LIMITS.MAX_TOTAL_SIZE) {
      throw new StorageError({
        message: 'Storage quota exceeded. Please delete old prompts to free up space.',
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: {
          total: totalSize,
          max: this.STORAGE_LIMITS.MAX_TOTAL_SIZE
        }
      });
    }
  }

  /**
   * Check if there's enough storage quota before performing a write operation
   * Throws an error if quota would be exceeded
   *
   * @param estimatedSize Estimated size of data to be written (in bytes)
   * @throws StorageError if quota check fails
   */
  private async checkQuotaBeforeWrite(estimatedSize: number): Promise<void> {
    try {
      const usage = await chrome.storage.local.getBytesInUse();
      const quota = chrome.storage.local.QUOTA_BYTES;

      const quotaCheck = checkQuotaAvailability(estimatedSize, usage, quota);

      if (!quotaCheck.canWrite) {
        throw new StorageError({
          type: 'STORAGE_QUOTA_EXCEEDED',
          message: quotaCheck.reason || 'Storage quota would be exceeded by this operation.',
          details: {
            estimatedSize,
            currentUsage: usage,
            totalQuota: quota,
            available: quotaCheck.available,
            percentageAfterWrite: quotaCheck.percentageAfterWrite
          }
        });
      }
    } catch (error) {
      // If it's already a StorageError, re-throw it
      if (error instanceof StorageError) {
        throw error;
      }
      // Otherwise, wrap it
      throw this.handleStorageError(error);
    }
  }

  /**
   * checkQuotaBeforeWrite for a write that changes the stored lists by `added` bytes, what they gain
   * less what they lose (categoriesGrowth, promptsGrowth). Only a write that adds bytes is checked:
   * one that frees as many as it adds, or more, goes through even past 98% (My-Prompt-Manager-mvme).
   *
   * @throws StorageError if the bytes added would take Chrome storage past the threshold
   */
  private async checkQuotaForGrowth(added: number): Promise<void> {
    if (added > 0) {
      await this.checkQuotaBeforeWrite(added);
    }
  }

  /** Moves the Prompts of one Category to another (already admitted) name, through Admission. */
  private moveCategoryPrompts(prompts: readonly StoredPrompt[], from: string, to: string): StoredPrompt[] {
    const now = Date.now();

    return prompts.map(prompt => {
      if (prompt.category !== from) {
        return prompt;
      }

      const admission = admitEdit(prompt, { category: to }, now);
      if (!admission.ok) {
        throw new AdmissionRefusedError(admission.errors);
      }
      return admission.prompt;
    });
  }

  /** Admission for a Category name: the same rules as a Prompt's category field. */
  private admitCategoryName(name: string): string {
    const admission = admit({ category: name });
    if (!admission.ok) {
      throw new AdmissionRefusedError(admission.errors);
    }
    return admission.text.category ?? name;
  }

  private handleStorageError(error: unknown): StorageError | AdmissionRefusedError {
    // If it's already a StorageError, return it as-is to preserve details
    if (error instanceof StorageError) {
      return error;
    }

    // A refused Admission is not a storage failure: keep its type and refusals for the caller
    if (error instanceof AdmissionRefusedError) {
      return error;
    }

    const errorMessage = error instanceof Error ? error.message : String(error);

    // Chrome's own refusal past its quota: a write that goes through unchecked, or one whose room
    // another context took after the check, meets it (My-Prompt-Manager-khzm)
    if (isQuotaRefusal(error)) {
      return new StorageError({
        type: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Storage quota exceeded. Please delete some prompts to free up space.',
        details: error
      });
    }

    if (errorMessage.includes('storage API')) {
      return new StorageError({
        type: 'STORAGE_UNAVAILABLE',
        message: 'Storage API is unavailable. Please try again later.',
        details: error
      });
    }

    if (error instanceof SyntaxError) {
      return new StorageError({
        type: 'DATA_CORRUPTION',
        message: 'Data corruption detected. Some data may need to be recovered.',
        details: error
      });
    }

    return new StorageError({
      type: 'VALIDATION_ERROR',
      message: errorMessage || 'An unknown storage error occurred.',
      details: error
    });
  }
}
