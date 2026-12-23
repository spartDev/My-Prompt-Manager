import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';

import { isValidHexColor } from '../constants/colors';
import {
  type AppError, 
  type Category,
  DEFAULT_CATEGORY,
  DEFAULT_SETTINGS,
  type DeletedCategory,
  type ErrorType,
  type Prompt,
  type PromptIdAsRead,
  type Settings,
  type StorageData
} from '../types';
import { AsyncMutex } from '../utils/asyncMutex';
import { ensureStorageAvailable } from '../utils/chromeStorage';
import { toError } from '../utils/error';
import * as Logger from '../utils/logger';
import { findAsRead } from '../utils/promptIdAsRead';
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
  scrubStoredText,
  togglePin,
  withId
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

/**
 * A write to one Prompt (an edit, a deletion, a pin, a use counted) refused because the Prompts under the id it was
 * given are no longer those of the read it came from. The id named two Prompts or more in that read, made while
 * storage was too full for their new ids, and they were given ids of their own since, by the writer's own read
 * (deletePrompt, My-Prompt-Manager-ejjq) or by an earlier one, of the same window or of another
 * (My-Prompt-Manager-2jk9), or one was deleted; or another Prompt took the card's place, under an id that named one
 * alone too (findAsRead, My-Prompt-Manager-idcm). Which one was meant can no longer be told. Nothing is written; the caller reads the Prompts again,
 * each now as stored, and the user chooses again. Typed, so App tells it from a failure: the Prompt was not
 * saved, deleted or pinned, and the Library is read again.
 */
export class PromptChangedError extends StorageError {
  constructor(id: string) {
    super({ type: 'VALIDATION_ERROR', message: `Prompt with id ${id} changed since it was read` });
    this.name = 'PromptChangedError';
  }
}

/**
 * The index among `prompts`, as a writer reads them under the PROMPTS lock, of the Prompt a caller means by `id`
 * and what its read said of it (`asRead`, findAsRead): refused when the Prompts under the id are no longer those
 * of that read (PromptChangedError), and when no Prompt bears it (not found). While two Prompts share an id, each
 * is found by its rank among them, the stored order being one no writer changes (docs/SERVICES_AND_HOOKS.md,
 * My-Prompt-Manager-idcm); without `asRead`, the first.
 */
const indexAsRead = (prompts: readonly StoredPrompt[], id: string, asRead: PromptIdAsRead | undefined): number => {
  const found = findAsRead(prompts, id, asRead);
  if (found.kind === 'changed') {
    throw new PromptChangedError(id);
  }
  if (found.kind === 'missing') {
    throw refusal(`Prompt with id ${id} not found`);
  }
  return found.index;
};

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
   * The Prompt is stored, as Admission let it in, under the id the restore gives it (promptIdsToRestore), one
   * that no other Prompt of the Backup is stored under: the Library gained or replaced one Prompt for each
   * Prompt reported (My-Prompt-Manager-uclj).
   */
  readonly imported: (prompt: Prompt) => void;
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
 * keeps the id. The one rule of the read (mendedCategories, My-Prompt-Manager-szi4) and of a restore
 * (categoriesToRestore, My-Prompt-Manager-86zn), so the two agree on which Category keeps an id. The new id is
 * `makeId`'s, asked again, the attempt counted from 1, while a Category of the entries bears the one it gives.
 */
const withOwnIds = <T>(entries: readonly T[], makeId: (category: Category, attempt: number) => string): (T | Category)[] => {
  const taken = new Set<unknown>(entries.flatMap(entry => (isCategory(entry) ? [entry.id] : [])));
  const renewed = new Map(categoriesSharingAnId(entries).map(({ index, category }) => {
    let attempt = 1;
    let id = makeId(category, attempt);
    while (taken.has(id)) {
      attempt += 1;
      id = makeId(category, attempt);
    }
    taken.add(id);
    return [index, { ...category, id }];
  }));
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
 * The stored entries as the read of the Categories mends them, but for the default Category it adds: each
 * Category that bears the very name of one before it merged into it (withoutRepeatedNames), then an id of its
 * own given to each that still carries the id of one before it (withOwnIds). That id is made from the id they
 * share and the Category's name (a UUID of version 5), which no other Category left bears, so the same entries
 * always give the same ids: the list getCategories returns when storage refuses to write this one shows each
 * Category under the id the write leaves it, whichever surface writes it, the upgrade pass included, and whenever
 * (My-Prompt-Manager-c5p0, My-Prompt-Manager-pj9s). Not from its rank, which an entry gone from before it would change.
 */
const mendedCategories = <T>(entries: readonly T[]): (T | Category)[] =>
  withOwnIds(withoutRepeatedNames(entries), ({ id, name }, attempt) => uuidv5(JSON.stringify([id, name, attempt]), SHARED_ID_NAMESPACE));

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
  }), () => uuidv4());
};

/**
 * The namespace of the ids made from a shared one: a restore's for the later Prompts of a Backup stored under
 * one id (promptIdsToRestore), and the read's for the later Categories (mendedCategories)
 */
const SHARED_ID_NAMESPACE = '6f1c2d9e-3b4a-4e57-9c8d-2a7f5e1b0c43';

/**
 * The id each Prompt of a Backup is restored under, in the Backup's order (importPrompts): its id as Chrome
 * stores it (asStored), so restoring a Backup again finds each Prompt under the id it was stored under and
 * replaces it (My-Prompt-Manager-86zn). A later Prompt of the Backup with the stored id of one before it,
 * which a Backup taken from a Library before My-Prompt-Manager-3dh7, or while storage was too full for the
 * read's new ids, can hold, and a hand edit too, takes an id of its own, as the read gives one: the Library
 * keeps both, where the second replaced the first (My-Prompt-Manager-uclj). That id is made from the stored
 * id and the Prompt's rank among those that bear it (a UUID of version 5), so the same Backup restored again
 * gives the Prompt the same id and replaces it, rather than storing it twice; one that a Prompt of the Backup
 * bears, or that the restore already gives, is never made, the next rank taken instead. `undefined` for a
 * Prompt without a string id, which the restore refuses.
 */
const promptIdsToRestore = (prompts: readonly Prompt[]): (string | undefined)[] => {
  const storedIds = prompts.map(prompt => (typeof prompt.id === 'string' ? asStored(prompt.id) : undefined));
  const taken = new Set(storedIds.filter(id => id !== undefined));
  const ranks = new Map<string, number>();
  return storedIds.map(id => {
    if (id === undefined) {
      return undefined;
    }
    const rank = (ranks.get(id) ?? 0) + 1;
    ranks.set(id, rank);
    if (rank === 1) {
      return id;
    }
    let attempt = rank;
    let own = uuidv5(`${String(attempt)}:${id}`, SHARED_ID_NAMESPACE);
    while (taken.has(own)) {
      attempt += 1;
      own = uuidv5(`${String(attempt)}:${id}`, SHARED_ID_NAMESPACE);
    }
    taken.add(own);
    return own;
  });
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
 * Admission writes a lone surrogate as U+FFFD, as Chrome does (My-Prompt-Manager-imoy), so a name it admitted is
 * in that form already. Before, it kept one, and compared as given, a Backup's name that holds one never met its own
 * stored copy: each restore added the Category again beside it, under the same stored name
 * (My-Prompt-Manager-86zn). The other writers compare names as admitted (categoryNamed).
 */
const categoryStoredAs = (entries: readonly unknown[], name: string, except?: number): PlacedCategory | undefined => {
  const key = asStored(name).toLowerCase();
  return placedAt(entries, entries.findIndex((entry, index) =>
    index !== except && isCategory(entry) && asStored(entry.name).toLowerCase() === key));
};

type Move = DeletedCategory['movedPrompts'][number];

/**
 * Whether a Prompt found where a move left it goes back with that move: its last edit is the time of the move
 * (the deletion stamped it), a later one (edited since), or one between the last edit the deletion found on it
 * and the move (edited since on a clock set back, Copilot 4953890748 on PR #871). One last edited at or before
 * that one may be an older copy restored since under its id, from a Backup, which the restore put where the
 * Backup had it: taken for one edited on a clock set back, it went into the deleted Category over the Backup's
 * (Copilot 4954796127 on PR #879). It stays, as one edited on a clock set back that far does.
 */
const goesBack = (updatedAt: number, move: Move): boolean => updatedAt >= move.movedAt || updatedAt > move.updatedAt;

/** A Prompt at the Undo, as matchMoves reads it: under the id it had before the Undo's read gave it a new one */
type Found = Readonly<Pick<Prompt, 'id' | 'title' | 'content' | 'createdAt' | 'updatedAt'> & { inDefault: boolean }>;
type Bearer = DeletedCategory['sharedBearers'][number];

/** Whether a Prompt is as the deletion left a bearer of its id: the same text, and the last edit it had then */
const isAsLeft = (prompt: Found, bearer: Bearer): boolean =>
  prompt.updatedAt === (bearer.movedAt ?? bearer.updatedAt) && prompt.title === bearer.title && prompt.content === bearer.content;

/**
 * The bearers of an id each Prompt now under it can be, all created at one time: `found` and `bearers` in the
 * stored order, which no route changes, so each Prompt is a later bearer than the one before it. One as the
 * deletion left a bearer is that one, or its copy; any other, edited since, can be any. Undefined when they
 * cannot all be bearers: one was added under the id since, or one edited since passes for another, given its text
 * at the very time of its last edit.
 *
 * Each Prompt is compared only with the bearers it can be, never with every one: a table of each Prompt with each
 * bearer made the Undo of 5,000 copies under one id, their texts filling the quota, take 4.7 s in Chromium, 100 MB for
 * the table, synchronously, both storage locks held (Copilot 5024651417 and Codex 5024896054 on PR #920).
 */
const bearersEachCanBe = (found: readonly Found[], bearers: readonly Bearer[]): Bearer[][] | undefined => {
  // What isAsLeft compares, of each bearer: a Prompt that has none of them was edited since
  const left = new Set(bearers.map(({ title, content, updatedAt, movedAt }) => JSON.stringify([movedAt ?? updatedAt, title, content])));
  const edited = found.map(({ title, content, updatedAt }) => !left.has(JSON.stringify([updatedAt, title, content])));
  const canBe = (rank: number, at: number): boolean => edited[rank] || isAsLeft(found[rank], bearers[at]);
  // The first bearer each can be, once those before it have theirs, and, from the end, the last one
  const first: number[] = [];
  let next = 0;
  for (const rank of found.keys()) {
    while (next < bearers.length && !canBe(rank, next)) { next += 1; }
    if (next === bearers.length) {
      return undefined;
    }
    first.push(next);
    next += 1;
  }
  const last = [...first];
  next = bearers.length - 1;
  for (let rank = found.length - 1; rank >= 0; rank -= 1) {
    while (!canBe(rank, next)) { next -= 1; }
    last[rank] = next;
    next -= 1;
  }
  return found.map((_, rank) => bearers.slice(first[rank], last[rank] + 1).filter((_bearer, at) => canBe(rank, first[rank] + at)));
};

/**
 * The move a Prompt goes back with, from the bearers it can be, under an id two or more bore at the deletion: none
 * unless the deletion moved every one of them, and, when the Prompt needs its last edit from before the move back,
 * they had the same.
 */
const moveTold = (prompt: Found, canBe: readonly Bearer[]): Move | undefined => {
  const moves = canBe.flatMap(({ id, updatedAt, movedAt }): Move[] => (movedAt === undefined ? [] : [{ id, updatedAt, movedAt }]));
  const told = moves.length === canBe.length && moves.every(move => goesBack(prompt.updatedAt, move)
    && (prompt.updatedAt !== move.movedAt || move.updatedAt === moves[0].updatedAt));
  return told ? moves[0] : undefined;
};

/**
 * Which Prompt each move of a Category deletion goes back to, by the Prompt's place in `prompts` (the Prompts at
 * the Undo), for restoreCategory: Prompts of the default Category only, each once, and only one whose last edit
 * can follow the move (goesBack).
 *
 * An id one Prompt bore at the deletion names it: its move goes to the Prompt under the id, or, when a hand edit
 * added one since, to the one the deletion stamped, else the first edited since, else the first.
 *
 * Two Prompts can share an id (My-Prompt-Manager-3dh7): both moved, or one moved and one the deletion left where it
 * was, in another Category or in the default Category already. The id then names neither, nor does the place under
 * it, as a deletion from another window can take either (My-Prompt-Manager-idcm), and a read can give the later ones
 * ids of their own; nor does the last edit, as one left in place can be edited since, or written in the very
 * millisecond of the move. Told by those, the Undo moved a Prompt the deleted Category never held, left one it did,
 * or gave one the last edit of the other (Codex 4954731404 and Copilot 4954796167 on PR #879, My-Prompt-Manager-a5tq,
 * Codex 5019981184, Copilot 5020041288 and CodeRabbit 5018151706 on PR #920). `sharedBearers` holds what each bearer
 * of such an id was (DeletedCategory), and a Prompt goes back only when that tells it is one the deletion moved:
 *
 * - its time of creation, which no edit changes, is that of bearers it moved only;
 * - among bearers created at one time, as copies are, it is as the deletion left one it moved, or, edited since, the
 *   stored order leaves it no other, the others being there (bearersEachCanBe).
 *
 * One it cannot tell stays where it is, Verbatim: edited since, the only one left of two created at one time, one of
 * which the deletion did not move; or a copy as the deletion left it, of two that had each its own last edit. So does
 * one added under the id since, and, among those created at its time, each one edited since; and each one created at
 * one time, when an edit gave one the text another had at the deletion, at the very time of the move, on a clock set
 * back, while the other was edited too (CodeRabbit 5021044580 on PR #920). The other deleted, nothing stored tells
 * such a one from it: it takes its move.
 *
 * One pass over `prompts` finds the Prompts under each id moved, and each id's moves meet only those: a pass over
 * the Library for each id made the Undo of a Category of 10,000 Prompts take over a second, synchronously in the
 * popup, both storage locks held (Codex 4953753629 and Copilot 4953890695 on PR #871). Exported for its tests,
 * which time it.
 */
export const matchMoves = (
  moves: readonly Move[],
  prompts: readonly Found[],
  sharedBearers: DeletedCategory['sharedBearers']
): Map<number, Move> => {
  const moveOf = new Map(moves.map(move => [move.id, move]));
  // The places of the Prompts under each id moved, in the stored order
  const placesOf = new Map<string, number[]>();
  prompts.forEach(({ id }, at) => {
    if (!moveOf.has(id)) {
      return;
    }
    const places = placesOf.get(id);
    if (places === undefined) {
      placesOf.set(id, [at]);
    } else {
      places.push(at);
    }
  });
  const matched = new Map<number, Move>();
  const goBack = (at: number, move: Move | undefined): void => {
    if (move !== undefined && prompts[at].inDefault && goesBack(prompts[at].updatedAt, move)) {
      matched.set(at, move);
    }
  };
  // The bearers of each id two or more bore, by their time of creation
  const bearersOf = new Map<string, Map<number, Bearer[]>>();
  for (const bearer of sharedBearers) {
    const byCreation = bearersOf.get(bearer.id) ?? new Map<number, Bearer[]>();
    const createdThen = byCreation.get(bearer.createdAt) ?? [];
    createdThen.push(bearer);
    bearersOf.set(bearer.id, byCreation.set(bearer.createdAt, createdThen));
  }
  for (const [id, move] of moveOf) {
    const places = placesOf.get(id) ?? [];
    const byCreation = bearersOf.get(id);
    if (byCreation === undefined) {
      if (places.length > 0) {
        goBack(places.find(at => prompts[at].updatedAt === move.movedAt)
          ?? places.find(at => prompts[at].updatedAt > move.movedAt) ?? places[0], move);
      }
      continue;
    }
    for (const [createdAt, bearers] of byCreation) {
      let told = places.filter(at => prompts[at].createdAt === createdAt);
      let canBe = bearersEachCanBe(told.map(at => prompts[at]), bearers);
      if (canBe === undefined && told.length > bearers.length) {
        // One was added since: only those as the deletion left them can still be told. With no more of them than the
        // record holds, one edited since passes for another as the deletion left it, and none is told
        told = told.filter(at => bearers.some(bearer => isAsLeft(prompts[at], bearer)));
        canBe = bearersEachCanBe(told.map(at => prompts[at]), bearers);
      }
      canBe?.forEach((ones, rank) => { goBack(told[rank], moveTold(prompts[told[rank]], ones)); });
    }
  }
  return matched;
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
  sharedBearers: DeletedCategory['sharedBearers'];
  namesakes: DeletedCategory['namesakes'];
  renewedIds: DeletedCategory['renewedIds'];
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

/** No id: a read that split none (PromptsRead) */
const NO_IDS: ReadonlySet<string> = new Set();

/** The stored Prompts as a reader under the PROMPTS lock reads them (readPromptsRepairing) */
interface PromptsRead {
  /** The value stored under the prompts key, with the new ids once they are written */
  readonly entries: unknown;
  /** The value as the read found it, before any new id: each entry in the same place as in `entries` */
  readonly stored: unknown;
  /**
   * The ids that this read gave Prompts new ids in place of, and wrote: each named two Prompts or more until
   * this read, so a caller given one, from a list read before, cannot tell which was meant (deletePrompt)
   */
  readonly split: ReadonlySet<string>;
  /**
   * The entries with the new ids, each in its place, when Chrome refused to write them: `entries` holds them
   * as stored. A writer that frees room can write them with its own change (deleteCategory)
   */
  readonly unwritten?: readonly unknown[];
}

/** The keys the upgrade pass writes in one set (writeScrubbed): `undefined` leaves the key as it is stored */
interface ScrubbedWrite {
  readonly prompts: readonly unknown[] | undefined;
  readonly categories: readonly unknown[] | undefined;
  readonly settings: unknown;
}

/** Two lists of the same entries, the very objects, in the same places */
const sameEntries = (entries: readonly unknown[], others: readonly unknown[]): boolean =>
  entries.length === others.length && entries.every((entry, index) => entry === others[index]);

/**
 * The writes the upgrade pass can make of the raw values it read (upgradeStoredData), each made of less than the
 * one before it: the pass makes the first, and the next only when Chrome refuses one for lack of room. One with
 * nothing to write leaves every key `undefined`.
 *
 * 1. Everything the pass repairs. The Categories first as the read of them mends them (mendedCategories): two of
 *    the very same name are one, the first staying, their Prompts naming it already, so nothing is re-pointed
 *    (My-Prompt-Manager-3dh7), and one that carries the id of one before it takes the id the read shows it under,
 *    stored or not. Then cleaned, and merged again should the cleaning keep two that it makes the very same. So
 *    the cleaning keeps the Category a read keeps, and each Category it leaves has the id the screen has for it:
 *    cleaned with the ids as stored, one it merged away left the id it shared to the next one, and a deletion, a
 *    rename or a new color of the first, on a screen that had read the two while storage was too full for their
 *    ids, changed the other (My-Prompt-Manager-pj9s). A Prompt stored without an id, hidden, which cannot be
 *    edited or deleted, is given one, and one that carries the id of one before it one of its own, as a read
 *    gives it (renewSharedIds, My-Prompt-Manager-3dh7).
 * 2. Without the new ids of Prompts that share one (My-Prompt-Manager-i495).
 * 3. The titles and the contents of the Prompts, cleaned, and nothing else: no new id, and the Categories, the
 *    names the Prompts and the settings give them left as stored, all together, so a read still shows each
 *    Category under the id it showed. It only takes bytes away, so storage that holds the Library holds it.
 */
function* scrubbedWrites(stored: {
  readonly prompts: unknown;
  readonly categories: unknown;
  readonly settings: unknown;
}): Generator<ScrubbedWrite, void> {
  const storedCategories: readonly unknown[] = Array.isArray(stored.categories) ? stored.categories : [];
  const { entries: cleaned, renames } = scrubStoredCategories(mendedCategories(storedCategories));
  const entries = withoutRepeatedNames(cleaned);
  const categories = sameEntries(entries, storedCategories) ? undefined : entries;
  const scrubbedSettings = scrubStoredSettings(stored.settings, renames);
  const settings = scrubbedSettings.changed ? scrubbedSettings.settings : undefined;

  const scrubbed = scrubStored(stored.prompts, renames);
  const identified = identifyStored(scrubbed.entries, uuidv4);
  const renewed = renewSharedIds(identified.entries, uuidv4);
  const withoutNewIds = scrubbed.changed || identified.changed ? identified.entries : undefined;
  yield { prompts: renewed.changed ? renewed.entries : withoutNewIds, categories, settings };
  if (renewed.changed) {
    yield { prompts: withoutNewIds, categories, settings };
  }

  const text = scrubStoredText(stored.prompts);
  if (categories !== undefined || settings !== undefined || identified.changed || scrubStored(text.entries, renames).changed) {
    yield { prompts: text.changed ? text.entries : undefined, categories: undefined, settings: undefined };
  }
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
   * written. When Chrome refuses the write at QUOTA_BYTES, the Prompts read as stored (readPromptsRepairing).
   * Never call it while holding PROMPTS (the locks are not reentrant): a locked writer reads through
   * readPromptsWithOwnIds() or readPromptsRepairing().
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

  /**
   * Edits the Prompt the caller means by this id and what the read it took the id from said of it (`asRead`,
   * indexAsRead): while two Prompts share the id, storage refusing their new ids, the one of the card's rank among
   * them, so the edit of the second never writes over the first (My-Prompt-Manager-idcm). Refused, nothing
   * written, when the Prompts under the id are no longer those of that read (PromptChangedError,
   * My-Prompt-Manager-2jk9): given ids of their own since, by this call's read or an earlier one, the id names the
   * first, whose title and text the edit of another card wrote over. Without `asRead`, the first.
   */
  updatePrompt(id: string, updates: PromptTextPatch, asRead?: PromptIdAsRead): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const { prompts: existingPrompts, readBack } = await this.readPromptsToWrite();
        const promptIndex = indexAsRead(existingPrompts, id, asRead);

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

  /**
   * Deletes the Prompt the caller means by this id and what the read it took the id from said of it (`asRead`,
   * indexAsRead), and that one only: while two Prompts share the id, storage refusing their new ids, the one of
   * the card's rank among them; before, both were deleted, whichever card was chosen, with no Undo
   * (My-Prompt-Manager-idcm). Refused, nothing deleted, when the id named two Prompts or more until this call's
   * own read gave each later one an id of its own (PromptChangedError, My-Prompt-Manager-ejjq): the list that gave
   * the id was read while storage refused the new ids, and the first was deleted, even when the user had chosen
   * the other, which was then hidden until the next read (CodeRabbit 4948034938). Refused too when the Prompts
   * under the id are no longer those of the caller's read, given their ids by an earlier read, of the same
   * window or of another (My-Prompt-Manager-2jk9), or one deleted since: the id names another Prompt than the
   * one chosen, which was deleted, with no Undo. The caller reads again and the user chooses again. Without
   * `asRead`, the first.
   */
  deletePrompt(id: string, asRead?: PromptIdAsRead): Promise<void> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const read = await this.readPromptsRepairing();
        const existingPrompts = readPrompts(read.entries);
        if (read.split.has(id)) {
          throw new PromptChangedError(id);
        }
        const promptIndex = indexAsRead(existingPrompts, id, asRead);
        const filteredPrompts = existingPrompts.filter((_prompt, index) => index !== promptIndex);

        // Not checked against the quota: a deletion is how the user makes room, though its write, as
        // every write through writePrompts, gives the Prompts stored before 1.8.0 their usage fields
        // (docs/SERVICES_AND_HOOKS.md, quota)
        await this.writePrompts(filteredPrompts);
      } catch (error) {
        throw this.handleStorageError(error);
      }
    });
  }

  /**
   * Counts a use on the Prompt the Prompt selector inserted, which its id and what the selector's read said of it
   * (`asRead`, indexAsRead) name: while two Prompts share the id, the one of its rank among them. Refused, nothing
   * counted, when the Prompts under the id are no longer those of that read (PromptChangedError): the use would
   * count on another Prompt (My-Prompt-Manager-idcm). Without `asRead`, as the content script of an earlier Release
   * reports a use, the first.
   */
  incrementUsageCount(id: string, asRead?: PromptIdAsRead): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const existingPrompts = readPrompts(await this.readPromptsWithOwnIds());
        const promptIndex = indexAsRead(existingPrompts, id, asRead);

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

  /**
   * Pins or unpins the Prompt the caller means by this id and what its read said of it (`asRead`, indexAsRead):
   * while two Prompts share the id, the one of the card's rank among them, never the first for the second's card
   * (My-Prompt-Manager-idcm). Refused, nothing written, when the Prompts under the id are no longer those of that
   * read (PromptChangedError). Pinning is a personal preference, not an edit: it leaves updatedAt untouched. The
   * pin is read under the lock, so rapid toggles never act on a stale value.
   */
  togglePinned(id: string, asRead?: PromptIdAsRead): Promise<Prompt> {
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const existingPrompts = readPrompts(await this.readPromptsWithOwnIds());
        const promptIndex = indexAsRead(existingPrompts, id, asRead);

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
   * Each Prompt is admitted, checked and written in turn (restorePrompt), under an id no other Prompt
   * of the Backup takes (promptIdsToRestore), and `report` hears of it: a Prompt Admission refuses is
   * skipped and the restore goes on. Any other error (the Library cap, the quota, a Prompt with no id,
   * title or content, a failed write) stops it and rejects: the Prompts restored before it stay stored.
   */
  importPrompts(prompts: readonly Prompt[], report: ImportPromptsReport): Promise<void> {
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () => this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => {
      try {
        const library = await this.readRestoringLibrary();
        const ids = promptIdsToRestore(prompts);
        for (const [index, prompt] of prompts.entries()) {
          try {
            report.imported(await this.restorePrompt(library, prompt, ids[index]));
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
   * Restores one Prompt of a Backup into `library`, which it updates once the write is done, under `id`,
   * the one promptIdsToRestore gives it: the Library's Prompt with that id is replaced, else the Prompt is
   * added under it. Caller holds CATEGORIES and PROMPTS. Nothing is written, and `library` is left as it
   * was, when it throws.
   */
  private async restorePrompt(library: RestoringLibrary, prompt: Prompt, id: string | undefined): Promise<Prompt> {
    // The Library's copy of the Prompt is found by that id
    const restoring = id === undefined ? prompt : { ...prompt, id };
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
   * put back a list read before another context's Category write. When Chrome refuses that write, as at
   * QUOTA_BYTES, the read does not fail: it returns the Categories as that write would leave them
   * (mendedCategories), but without the default Category when it is not stored. So each has the id the repair
   * leaves it once it is stored, by this surface or another, and a write to it then changes that Category, never
   * another (My-Prompt-Manager-c5p0). A Category merged away hides no Prompt: its Prompts name the one that
   * stays. Until then a writer, which reads through readCategoriesWithDefault(), is refused, as the list it
   * would write follows a repair that is not stored.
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
          // Chrome can refuse the repair at QUOTA_BYTES (the default Category and a new id add bytes). The read
          // returns what it would have stored, but for the default Category
          Logger.warn('Categories read without storing their repair: storage refused it', {
            component: 'StorageManager',
            reason: toError(error).message
          });
          return mendedCategories(readCategories(stored));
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
   * My-Prompt-Manager-szi4), as a restore gives a Backup's Categories one (categoriesToRestore), both by
   * mendedCategories, which getCategories returns when this write is refused.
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
    if (hasDefault && categoriesNamedAsOneBefore(entries).size === 0 && categoriesSharingAnId(entries).length === 0) {
      return entries;
    }
    const mended = mendedCategories(entries);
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
   *
   * When its read could not write the new ids of Prompts that share one, storage being too full
   * (readPromptsRepairing), the deletion writes them in its own write, which frees room, and records them
   * (renewedIds), so no read after it takes for them the room the Undo needs, and the Undo finds each Prompt
   * it moved by the id it moved it under (My-Prompt-Manager-ejjq). Before, the read that followed gave the
   * later of two Prompts moved under one id its own, and the Undo, which finds them by id, left it in the
   * default Category. When Chrome refuses that write too, the deletion frees fewer bytes than the new ids
   * add: it is written without them, as before, and no read after it can write them either. For each id of a
   * Prompt it moved that two or more bore, as it wrote them, it records what every bearer was and whether it moved
   * it (sharedBearers): the Undo moves back under such an id only a Prompt this tells is one it moved (matchMoves,
   * My-Prompt-Manager-37g7, My-Prompt-Manager-idcm).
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
          const read = await this.readPromptsRepairing();
          const prompts = readPrompts(read.entries);

          // The deletion from `library`, the Prompts as read, `renewedIds` the new ids among them it writes
          const deleteFrom = async (
            library: readonly StoredPrompt[],
            renewedIds: DeletedCategory['renewedIds']
          ): Promise<DeletedCategory> => {
            const updatedPrompts = this.moveCategoryPrompts(library, categoryToDelete.name, DEFAULT_CATEGORY);
            // Each by its place, its last edit before and after the move: two may share an id
            const movedPrompts = library.flatMap((prompt, at) => (prompt.category === categoryToDelete.name
              ? [{ id: prompt.id, updatedAt: prompt.updatedAt, movedAt: updatedPrompts[at].updatedAt }]
              : []));
            // Every Prompt that bore the id of one it moved, moved or not, when two or more bore it
            const bearing = new Map(movedPrompts.map(({ id: of }) => [of, 0]));
            for (const prompt of library) {
              const borne = bearing.get(prompt.id);
              if (borne !== undefined) {
                bearing.set(prompt.id, borne + 1);
              }
            }
            const sharedBearers = library.flatMap(({ id: of, title, content, category, createdAt, updatedAt }, at) =>
              ((bearing.get(of) ?? 0) < 2 ? [] : [{
                id: of, title, content, createdAt, updatedAt,
                movedAt: category === categoryToDelete.name ? updatedPrompts[at].updatedAt : undefined
              }]));
            if (movedPrompts.length === 0 && renewedIds.length === 0) {
              await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, filteredCategories);
            } else {
              // Update both categories and prompts atomically with both locks held
              await this.writeCategoriesAndPrompts(filteredCategories, updatedPrompts);
            }
            return mintDeleted({ category: categoryToDelete, index, movedPrompts, sharedBearers, namesakes, renewedIds });
          };

          if (read.unwritten !== undefined) {
            // The new ids storage refused the read, each Prompt in its place (renewSharedIds keeps them)
            const renewed = readPrompts(read.unwritten);
            const renewedIds = renewed.flatMap((prompt, at) =>
              (prompt.id === prompts[at].id ? [] : [{ id: prompt.id, sharedId: prompts[at].id }]));
            try {
              return await deleteFrom(renewed, renewedIds);
            } catch (error) {
              if (!isQuotaRefusal(error)) {
                throw error;
              }
              Logger.warn('Category deleted without the new ids of Prompts that share one: storage refused them', {
                component: 'StorageManager',
                reason: toError(error).message
              });
            }
          }
          return await deleteFrom(prompts, []);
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
   *
   * The Prompts it moved are found by the id it moved them under, each Prompt once, and under an id two or more
   * bore at the deletion, a Prompt goes back only when the deletion's record tells it is one it moved (matchMoves):
   * one edited since from another window keeps its edit, any other gets back its own last edit, and one the record
   * cannot tell from another stays where it is. Only those in the default Category go back, so one moved elsewhere
   * since stays there, and only those whose last edit can follow the move: the time of the move, a later one, or one
   * after the last edit the deletion found on the Prompt, so an older copy restored since under its id, from a
   * Backup, stays where the restore put it (Copilot 4954796127 on PR #879). A Prompt to which the Undo's own read
   * just gave an id of its own is found by the one it had (My-Prompt-Manager-ejjq); one to which a read before the
   * Undo gave it, from another window, when the deletion was written with the id it shared, is not: nothing stored
   * ties its new id, a random one, to that id, so it stays in the default Category (My-Prompt-Manager-37g7). The new
   * ids the deletion wrote (renewedIds), and those the Undo's read just wrote, take bytes the Library did not hold
   * before the deletion: when Chrome refuses the Undo at QUOTA_BYTES, it is written again with each of those
   * Prompts under the id it shared, the Library then as it was before the deletion, which storage held. The
   * read after it returns those ids, as stored, while storage refuses the new ones.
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

        const read = await this.readPromptsRepairing();
        const prompts = readPrompts(read.entries);
        // Each Prompt's id as the read found it, before any new id it just gave
        const foundAs = read.split.size === 0 ? prompts.map(prompt => prompt.id) : readPrompts(read.stored).map(prompt => prompt.id);
        const moveOf = matchMoves(deleted.movedPrompts, prompts.map((prompt, at) => ({
          id: foundAs[at],
          title: prompt.title,
          content: prompt.content,
          createdAt: prompt.createdAt,
          updatedAt: prompt.updatedAt,
          inDefault: prompt.category === DEFAULT_CATEGORY
        })), deleted.sharedBearers);
        let returned = 0;
        const updatedPrompts = prompts.map((prompt, at) => {
          const move = moveOf.get(at);
          if (move === undefined) {
            return prompt;
          }
          returned += 1;
          return prompt.updatedAt === move.movedAt
            ? returnPrompt(prompt, back.name, move.updatedAt)
            : repointPrompt(prompt, back.name);
        });
        // The id each Prompt given a new one since the deletion's read shared before it
        const sharedIds = new Map<string, string>([
          ...deleted.renewedIds.map(({ id, sharedId }): [string, string] => [id, sharedId]),
          ...prompts.flatMap((prompt, at): [string, string][] => (prompt.id === foundAs[at] ? [] : [[prompt.id, foundAs[at]]]))
        ]);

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
        try {
          if (returned === 0) {
            await this.setStorageData(this.STORAGE_KEYS.CATEGORIES, updatedCategories);
          } else {
            await this.writeCategoriesAndPrompts(updatedCategories, updatedPrompts);
          }
        } catch (error) {
          const asBefore = updatedPrompts.map(prompt => {
            const sharedId = sharedIds.get(prompt.id);
            return sharedId === undefined ? prompt : withId(prompt, sharedId);
          });
          if (!isQuotaRefusal(error) || asBefore.every((prompt, at) => prompt === updatedPrompts[at])) {
            throw error;
          }
          Logger.warn('Category restored with Prompts that share an id: storage refused their new ids', {
            component: 'StorageManager',
            reason: toError(error).message
          });
          await this.writeCategoriesAndPrompts(updatedCategories, asBefore);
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
   * write. Safe to run any number of times. A Category that carries the id of one before it takes the one the
   * read shows it under, so each Category the pass leaves is the one a screen that read them before it means by
   * its id, and one it merged away is found no more (My-Prompt-Manager-pj9s).
   *
   * New ids, and the default Category's name over an emptied one, add bytes, which storage close to QUOTA_BYTES
   * refuses: the pass then writes less (scrubbedWrites), so the cleaning of the text is stored and the pass
   * resolves rather than fail at every startup (My-Prompt-Manager-i495); a pass with room, or for the ids a read,
   * makes the repairs it left. Any other failure fails the pass.
   */
  upgradeStoredData(): Promise<{ promptsChanged: boolean; categoriesChanged: boolean }> {
    // Same lock order as updateCategory, CATEGORIES then PROMPTS, with SETTINGS last
    return this.mutex.withLock(this.STORAGE_KEYS.CATEGORIES, () =>
      this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, () =>
        this.mutex.withLock(this.STORAGE_KEYS.SETTINGS, async () => {
          try {
            // Raw values: getPrompts drops malformed entries and getCategories may write the default Category
            const writes = scrubbedWrites({
              prompts: await this.getStorageData<unknown>(this.STORAGE_KEYS.PROMPTS),
              categories: await this.getStorageData<unknown>(this.STORAGE_KEYS.CATEGORIES),
              settings: await this.getStorageData<unknown>(this.STORAGE_KEYS.SETTINGS)
            });
            let refused: unknown;
            // Each is made only once the one before it is refused
            for (const scrubbed of writes) {
              const promptsChanged = scrubbed.prompts !== undefined;
              const categoriesChanged = scrubbed.categories !== undefined;
              try {
                if (promptsChanged || categoriesChanged || scrubbed.settings !== undefined) {
                  await this.writeScrubbed(scrubbed);
                }
                return { promptsChanged, categoriesChanged };
              } catch (error) {
                if (!isQuotaRefusal(error)) {
                  throw error;
                }
                refused = error;
                Logger.warn('Upgrade pass refused for lack of room', {
                  component: 'StorageManager',
                  reason: toError(error).message
                });
              }
            }
            throw refused;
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
   * compared as stored, the first keeping it (renewSharedIds, My-Prompt-Manager-3dh7), written at once
   * (readPromptsRepairing). Caller holds PROMPTS.
   */
  private async readPromptsWithOwnIds(): Promise<unknown> {
    return (await this.readPromptsRepairing()).entries;
  }

  /**
   * The stored Prompts as a reader under the PROMPTS lock reads them (PromptsRead): the value stored under the
   * prompts key, raw, with a new id given to each Prompt that carries the id of one before it, ids compared as
   * stored, the first keeping it (renewSharedIds, My-Prompt-Manager-3dh7), written at once. Every writer then
   * finds by an id the Prompt the screen shows under it, and the other keeps every other field, its text
   * Verbatim, and its place. The write changes nothing else: it puts the entries back as they are stored, the
   * entries that are not readable Prompts in their places, and gives no Prompt its usage fields
   * (writeScrubbed). Without a quota check, as a read must not fail (docs/SERVICES_AND_HOOKS.md, quota).
   * Nothing is written when no two Prompts share an id. Caller holds PROMPTS.
   *
   * A new id adds bytes, so Chrome can refuse the write at QUOTA_BYTES: the Prompts are then returned as
   * stored, their ids shared, as before the repair, and the new ids as `unwritten`. The read does not fail,
   * so the Library still opens and a Prompt can be deleted to free room, and no caller is handed an id that
   * is not stored, which a writer, reading again, would not find. The next read tries the repair again.
   */
  private async readPromptsRepairing(): Promise<PromptsRead> {
    const stored = await this.readStored(this.STORAGE_KEYS.PROMPTS);
    if (!Array.isArray(stored)) {
      return { entries: stored, stored, split: NO_IDS };
    }
    const renewed = renewSharedIds(stored, uuidv4);
    if (!renewed.changed) {
      return { entries: stored, stored, split: NO_IDS };
    }
    try {
      await this.writeScrubbed({ prompts: renewed.entries, categories: undefined, settings: undefined });
    } catch (error) {
      Logger.warn('Prompts that share an id kept it: storage refused their new ids', {
        component: 'StorageManager',
        reason: toError(error).message
      });
      return { entries: stored, stored, split: NO_IDS, unwritten: renewed.entries };
    }
    // renewSharedIds keeps each entry in its place and returns the same object for one it leaves as it is
    const split = new Set(stored.flatMap((entry: unknown, index) => {
      const prompt = renewed.entries[index] === entry ? null : readPrompt(entry);
      return prompt === null ? [] : [prompt.id];
    }));
    return { entries: renewed.entries, stored, split };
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
   * writeCategoriesAndPrompts", used only by upgradeStoredData and by readPromptsRepairing, the
   * read's new ids for Prompts that share one. Both work on raw entries, change no Prompt's text, and
   * must keep the ones that are not StoredPrompts (malformed, or already over the limits) rather than
   * drop them, each in its place.
   * Writes only the keys given (`undefined` means the key is left alone), in one atomic set.
   */
  private async writeScrubbed(scrubbed: ScrubbedWrite): Promise<void> {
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
