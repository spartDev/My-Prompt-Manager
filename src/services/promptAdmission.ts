/**
 * Prompt Admission
 *
 * Pure module (no chrome.* dependency) shared by the popup, the service worker
 * and the content script. See CONTEXT.md (Admission, Verbatim, Hidden character)
 * and docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md.
 */

import { DEFAULT_CATEGORY } from '../constants';
import type { AppError, ErrorType } from '../types';

/** The one definition of the Prompt text limits; the forms, PromptManager and StorageManager read it here. */
export const PROMPT_LIMITS = {
  title: 100,
  content: 20_000,
  category: 50
} as const;

export type PromptField = keyof typeof PROMPT_LIMITS;

export interface PromptText {
  title: string;
  content: string;
  category: string;
}

export interface Refusal {
  field: PromptField;
  reason: 'empty' | 'too_long';
  length: number;
  max: number;
  /** Ready to show to the user. */
  message: string;
}

export type Refusals = Partial<Record<PromptField, Refusal>>;

export type Admission<T> = { ok: true; text: T } | { ok: false; errors: Refusals };

const FIELDS: readonly PromptField[] = ['title', 'content', 'category'];

const LABELS: Record<PromptField, string> = {
  title: 'Title',
  content: 'Content',
  category: 'Category name'
};

/**
 * Hidden characters: control characters (except newline, carriage return and tab),
 * zero-width space, bidi embeddings/overrides, U+2060-U+206F (word joiner, invisible
 * operators, bidi isolates, deprecated format characters) and the byte-order mark.
 *
 * Invisible characters that are part of ordinary writing are deliberately NOT here:
 * U+200C/U+200D joiners (emoji, Persian, Indic), U+200E/U+200F direction marks
 * (Hebrew, Arabic) and variation selectors.
 */
const HIDDEN_CHARACTERS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the purpose of this pattern
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u202A-\u202E\u2060-\u206F\uFEFF]/g;

/** Unicode tag characters (a way to hide text) */
const TAG_CHARACTER = /[\u{E0000}-\u{E007F}]/u;

/**
 * The three flag emoji built from tag characters, whose tag characters are kept: England (gbeng),
 * Scotland (gbsct) and Wales (gbwls). Each is 14 code units: the black flag and six tag characters.
 */
const FLAGS: readonly string[] = [
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}'
];
const FLAG_UNITS = 14;

/** A tag character is U+DB40 followed by a low half from U+DC00 to U+DC7F */
const TAG_HIGH_HALF = 0xdb40;
const isTagLowHalf = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdc7f;

/**
 * Removes the tag characters that are not inside one of the three flags until none is left: exactly the
 * text that one pass removing them, repeated until the text stops changing, gives (My-Prompt-Manager-jqca).
 *
 * Removing a tag character joins the units on each side of it, and a lone U+DB40 joined to a lone low half
 * from U+DC00 to U+DC7F is another tag character: one pass over '\uDB40' + U+E0001 + '\uDC69' leaves
 * U+E0069. Why only the joins are looked at again: after the first pass, every tag character outside a
 * flag is one that a removal joined, so each later pass looks only where the pass before joined two units.
 * A nest n levels deep costs n small steps, not n passes over the whole text, which on a crafted Backup or
 * Share code would freeze the popup for seconds to minutes. `before` and `after` chain the units still in
 * the text, so a join finds its two units however much was removed between them. Each pass decides which
 * tag characters are in a flag on the text as it was before it, as one replacement over the text does.
 */
function removeTagCharacters(text: string): string {
  if (!TAG_CHARACTER.test(text)) {
    return text;
  }

  const end = text.length;
  const before = new Int32Array(end);
  const after = new Int32Array(end);
  for (let at = 0; at < end; at++) {
    before[at] = at - 1;
    after[at] = at + 1;
  }
  const removed = new Uint8Array(end);

  const isTagAt = (high: number): boolean =>
    high >= 0 && text.charCodeAt(high) === TAG_HIGH_HALF && after[high] < end && isTagLowHalf(text.charCodeAt(after[high]));

  // A flag is the black flag then six tag characters: walk back over tag characters to a black flag, and
  // read the flag from there
  const inFlag = (high: number): boolean => {
    let start = high;
    for (let place = 1; place <= 6; place++) {
      const second = before[start];
      start = second >= 0 ? before[second] : -1;
      if (start < 0) {
        return false;
      }
      // U+1F3F4, the black flag
      if (text.charCodeAt(start) === 0xd83c && text.charCodeAt(second) === 0xdff4) {
        let units = '';
        for (let at = start; at < end && units.length < FLAG_UNITS; at = after[at]) {
          units += text[at];
        }
        return FLAGS.includes(units);
      }
      if (!isTagAt(start)) {
        return false;
      }
    }
    return false;
  };

  // The first pass looks at every tag character, by the index of its high half
  let tags: number[] = [];
  for (let at = 0; at < end - 1; at++) {
    if (isTagAt(at)) {
      tags.push(at);
    }
  }

  while (tags.length > 0) {
    const removing = tags.filter((high) => !inFlag(high));
    const joins: number[] = [];
    // In index order, the unit before each removal stays in the text: it marks the join
    for (const high of removing) {
      const left = before[high];
      const right = after[after[high]];
      removed[high] = 1;
      removed[after[high]] = 1;
      if (left >= 0) {
        after[left] = right;
      }
      if (right < end) {
        before[right] = left;
      }
      // Tag characters side by side make one join
      if (joins.at(-1) !== left) {
        joins.push(left);
      }
    }
    tags = joins.filter(isTagAt);
  }

  let kept = '';
  let run = 0;
  for (let at = 0; at < end; at++) {
    if (removed[at] === 1) {
      kept += text.slice(run, at);
      run = at + 1;
    }
  }
  return kept + text.slice(run);
}

/**
 * The Hidden characters below U+FFFF first: removing them can join two lone halves into a tag character,
 * removed next. Removing a tag character joins only halves, so it never makes one of the others.
 */
function removeHiddenCharacters(text: string): string {
  return removeTagCharacters(text.replace(HIDDEN_CHARACTERS, ''));
}

/**
 * A lone surrogate: half of a pair, alone. A high half (U+D800 to U+DBFF) not followed by a low half, or a
 * low half (U+DC00 to U+DFFF) not after a high half.
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Text as Chrome stores it: each lone surrogate replaced by U+FFFD, every other character as it is, as
 * Chrome writes a string it is given (tests/e2e/storage/lone-surrogate.spec.ts). Admission writes text in
 * this form (admit, My-Prompt-Manager-imoy), so what it returns is what the Library gives back. A restore
 * also compares a Backup's ids, which are not admitted, and its Category names with the stored ones in it:
 * compared as given, an id or a name that holds a lone surrogate never met its own stored copy, and each
 * restore of the Backup added the Prompt or the Category again (My-Prompt-Manager-86zn). A configuration code
 * gives a Custom site's name and description in this form too (sanitizeConfiguration). Text read from
 * storage holds no lone surrogate, so the upgrade pass has none to write.
 */
export const asStored = (text: string): string => text.replace(LONE_SURROGATE, '\uFFFD');

/** Title and category are labels and are trimmed; content is never trimmed. */
const TRIMMED: Record<PromptField, boolean> = {
  title: true,
  content: false,
  category: true
};

/** Some of the fields; `undefined` means absent. */
export type PromptTextPatch = { [K in PromptField]?: string | undefined };

/**
 * Admits Prompt text: removes Hidden characters, writes each lone surrogate as U+FFFD, as
 * Chrome stores it (asStored), trims title and category, and refuses (never shortens) text
 * that is empty or over the limits. Pure, so it doubles as the form's "would this be
 * admitted?" check. Admitting admitted text changes nothing.
 *
 * Takes the full text (create, Share code, restore) or a patch (an edit, or a Category
 * name on its own); a patch checks and returns only the fields that are present.
 */
export function admit(text: PromptText): Admission<PromptText>;
export function admit(patch: PromptTextPatch): Admission<PromptTextPatch>;
export function admit(input: PromptTextPatch): Admission<PromptTextPatch> {
  const errors: Refusals = {};
  const admitted: PromptTextPatch = {};

  for (const field of FIELDS) {
    const raw = input[field];
    if (raw === undefined) {
      continue;
    }

    // asStored after the Hidden characters are removed: removing one can join two halves into a pair, an
    // emoji split by U+200B, which is kept. One character for one, so no length changes
    const cleaned = asStored(removeHiddenCharacters(raw));
    const value = TRIMMED[field] ? cleaned.trim() : cleaned;
    const max = PROMPT_LIMITS[field];
    admitted[field] = value;

    // One reason per field, the first check that fails. A new check goes before too_long: the Undo of a
    // deleted Category lifts too_long (readmitCategoryName), so a check after it would go unseen there
    // for a name over the limit
    if (value.trim().length === 0) {
      errors[field] = {
        field,
        reason: 'empty',
        length: value.length,
        max,
        message: `${LABELS[field]} is required`
      };
    } else if (value.length > max) {
      errors[field] = {
        field,
        reason: 'too_long',
        length: value.length,
        max,
        message: `${LABELS[field]} cannot exceed ${max.toLocaleString('en-US')} characters`
      };
    }
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, text: admitted };
}

/**
 * A Prompt as read from storage: complete, with its text exactly as stored.
 *
 * Declared as a class with a private member so it is nominal: an object literal or an
 * object spread can never be assigned to it, only a value produced by this module.
 * (A `unique symbol` brand would survive object spread and could be forged.)
 * It widens to a plain `Prompt`, so UI code is unaffected.
 */
export declare class StoredPrompt {
  private readonly _stored: never;
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly category: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly usageCount: number;
  readonly lastUsedAt: number;
  readonly pinned?: boolean;
}

interface StoredFields {
  id: string;
  title: string;
  content: string;
  category: string;
  createdAt: number;
  updatedAt: number;
  usageCount: number;
  lastUsedAt: number;
  pinned?: boolean;
}

/** A pin is carried over only when it is a boolean; an unpinned Prompt may have no field. */
function pinOf(pinned: unknown): { pinned?: boolean } {
  return typeof pinned === 'boolean' ? { pinned } : {};
}

/** The only place a StoredPrompt value is made. */
function mintStored(fields: StoredFields): StoredPrompt {
  return fields as unknown as StoredPrompt;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Reads one stored entry, or returns null if it is not a Prompt (not an object, or
 * without a string id, title or content). Text is never altered, shortened or checked.
 *
 * Missing fields are filled in deterministically, with no clock: createdAt falls back
 * to updatedAt and then 0; an unused Prompt was last used when it was created, a used
 * one when it was updated; lastUsedAt is never before createdAt.
 */
export function readPrompt(raw: unknown): StoredPrompt | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.title !== 'string' ||
    typeof raw.content !== 'string'
  ) {
    return null;
  }

  const created = finiteNumber(raw.createdAt);
  const updated = finiteNumber(raw.updatedAt);
  const createdAt = created ?? updated ?? 0;
  const updatedAt = updated ?? createdAt;

  const count = finiteNumber(raw.usageCount);
  const usageCount = count !== undefined && count >= 0 ? Math.floor(count) : 0;

  const used = finiteNumber(raw.lastUsedAt);
  const fallbackLastUsedAt = usageCount > 0 ? updatedAt : createdAt;
  const lastUsedAt = Math.max(used !== undefined && used > 0 ? used : fallbackLastUsedAt, createdAt);

  return mintStored({
    id: raw.id,
    title: raw.title,
    content: raw.content,
    category: typeof raw.category === 'string' ? raw.category : DEFAULT_CATEGORY,
    createdAt,
    updatedAt,
    usageCount,
    lastUsedAt,
    ...pinOf(raw.pinned)
  });
}

const NO_RENAMES: ReadonlyMap<string, string> = new Map();

/**
 * A label is cleaned and trimmed, as Admission does: a Category name, a Prompt's category and the default
 * Category in the upgrade pass, and the name and the description of a Custom site as it is added or shared
 * (My-Prompt-Manager-w52f). It refuses nothing: its callers say what becomes of a label it empties.
 */
export function cleanLabel(name: string): string {
  return removeHiddenCharacters(name).trim();
}

/**
 * A reference to a Category in the upgrade pass: re-pointed if its Category was merged, otherwise
 * cleaned and trimmed; one that the pass empties names the default Category instead.
 */
function scrubCategoryReference(name: string, renames: ReadonlyMap<string, string>): string {
  const renamed = renames.get(name);
  if (renamed !== undefined) {
    return renamed;
  }

  const clean = cleanLabel(name);
  return clean === '' && name !== '' ? DEFAULT_CATEGORY : clean;
}

/**
 * The upgrade pass: removes Hidden characters from the title, content and
 * category of raw stored entries. It works on the raw value, never refuses, and never
 * shortens or drops anything (including over-limit and malformed entries), so existing
 * Prompts are cleaned without ever being lost. The title and the content are never trimmed;
 * the category is a label, trimmed as Admission trims it, and one that becomes empty names
 * the default Category instead. Entries with nothing to clean are returned as the same
 * objects; `changed` tells the caller whether a write is needed.
 *
 * `renames` are the merges reported by scrubStoredCategories: a Prompt whose category is the
 * stored name of a merged Category is re-pointed to the Category that absorbed it. Re-pointing
 * is not an edit; nothing else about the Prompt changes.
 */
export function scrubStored(
  raw: unknown,
  renames: ReadonlyMap<string, string> = NO_RENAMES
): { entries: unknown[]; changed: boolean } {
  return scrubFields(raw, FIELDS, renames);
}

/**
 * scrubStored for the title and the content alone, the category as it is stored: what the upgrade pass writes when
 * storage has no room for its other repairs, the Categories then left as stored too (scrubbedWrites in storage.ts).
 */
export function scrubStoredText(raw: unknown): { entries: unknown[]; changed: boolean } {
  return scrubFields(raw, ['title', 'content'], NO_RENAMES);
}

function scrubFields(
  raw: unknown,
  fields: readonly PromptField[],
  renames: ReadonlyMap<string, string>
): { entries: unknown[]; changed: boolean } {
  if (!Array.isArray(raw)) {
    return { entries: [], changed: false };
  }

  let changed = false;

  const entries = raw.map((entry: unknown) => {
    if (!isRecord(entry)) {
      return entry;
    }

    let scrubbed: Record<string, unknown> | undefined;

    for (const field of fields) {
      const value = entry[field];
      if (typeof value !== 'string') {
        continue;
      }

      const clean = field === 'category' ? scrubCategoryReference(value, renames) : removeHiddenCharacters(value);
      if (clean !== value) {
        scrubbed = scrubbed ?? { ...entry };
        scrubbed[field] = clean;
      }
    }

    if (!scrubbed) {
      return entry;
    }

    changed = true;
    return scrubbed;
  });

  return { entries, changed };
}

/** A Category name before and after a pass: cleaning (the upgrade pass) or Admission (a restore). */
export interface CategoryName {
  before: string;
  after: string;
}

export interface CategoryMergePlan {
  /** Positions, in the list given, of the Categories that are merged away. */
  merged: ReadonlySet<number>;
  /** Name (before) of each merged Category -> the exact name its Prompts must name now. */
  renames: ReadonlyMap<string, string>;
}

/**
 * The one rule for Categories whose names a pass made the same (ADR-001). Category names are
 * unique ignoring case, so when cleaning or Admission makes names the same ignoring case, one
 * Category is kept and the others are merged into it. Names that were already the same ignoring
 * case before the pass are left alone: a pass only merges what it made equal, wherever in the
 * list the changed name stands. So within a group of names that became the same, the names that
 * already had a partner ignoring case are all kept; when none had, the first is kept. A merged
 * Category's Prompts are re-pointed to the kept Category whose name is exactly the merged one's
 * new name, or else to the first kept one. A name the pass empties (only Hidden characters, or
 * only spaces once trimmed) is merged into the default Category; a name that was already empty
 * is left alone.
 *
 * Pure: it only plans. `undefined` stands for an entry that is not a Category and is skipped.
 */
export function planCategoryMerge(names: readonly (CategoryName | undefined)[]): CategoryMergePlan {
  /** Name after, lowercase -> the Categories whose names the pass made equal, in list order. */
  const groups = new Map<string, { index: number; name: CategoryName }[]>();
  const merged = new Set<number>();
  const renames = new Map<string, string>();

  names.forEach((name, index) => {
    if (name === undefined) {
      return;
    }

    if (name.after === '' && name.before !== '') {
      // A name the pass emptied is no name: the Category goes to the default Category
      merged.add(index);
      renames.set(name.before, DEFAULT_CATEGORY);
      return;
    }

    const key = name.after.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push({ index, name });
    groups.set(key, group);
  });

  for (const group of groups.values()) {
    const timesSeen = new Map<string, number>();
    for (const { name } of group) {
      const before = name.before.toLowerCase();
      timesSeen.set(before, (timesSeen.get(before) ?? 0) + 1);
    }

    // Names that already had a partner ignoring case are not the pass's doing: they stay
    const partnered = group.filter(({ name }) => (timesSeen.get(name.before.toLowerCase()) ?? 0) > 1);
    const kept = partnered.length > 0 ? partnered : group.slice(0, 1);
    const keptNames = kept.map(({ name }) => name.after);

    for (const member of group) {
      if (!kept.includes(member)) {
        merged.add(member.index);
        renames.set(member.name.before, keptNames.find((keptName) => keptName === member.name.after) ?? keptNames[0]);
      }
    }
  }

  return { merged, renames };
}

/**
 * The upgrade pass's other repair: a raw stored entry with a string title and content but no
 * string id is not a readable Prompt, so it is hidden from the Library and cannot be edited or
 * deleted. It is given an id from `newId` and nothing else about it changes. Other entries are
 * returned as the same objects; `changed` tells the caller whether a write is needed.
 */
export function identifyStored(
  entries: readonly unknown[],
  newId: () => string
): { entries: unknown[]; changed: boolean } {
  let changed = false;

  const identified = entries.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.id === 'string' ||
      typeof entry.title !== 'string' ||
      typeof entry.content !== 'string'
    ) {
      return entry;
    }

    changed = true;
    return { ...entry, id: newId() };
  });

  return { entries: identified, changed };
}

/**
 * The read's and the upgrade pass's repair of Prompts stored under one id (My-Prompt-Manager-3dh7): a raw
 * stored entry that reads as a Prompt (readPrompt) and carries the id of one before it, ids compared as
 * stored, is given a new id from `newId`, and nothing else about it changes, its place included. The first
 * keeps the id. Before My-Prompt-Manager-86zn, restoring twice a Backup whose Prompt id holds a lone
 * surrogate stored the Prompt again under the same stored id (Chrome writes U+FFFD in its place), and a hand
 * edit can leave the same: deletePrompt, which finds the Prompts by id, deleted both, and updatePrompt
 * edited the first whichever was meant. An entry that is not a readable Prompt is neither compared nor
 * changed. Other entries are returned as the same objects; `changed` tells the caller whether a write is
 * needed, so a Library with no shared id is never written.
 */
export function renewSharedIds(
  entries: readonly unknown[],
  newId: () => string
): { entries: unknown[]; changed: boolean } {
  const ids = new Set<string>();
  let changed = false;

  const renewed = entries.map((entry: unknown) => {
    const prompt = isRecord(entry) ? readPrompt(entry) : null;
    if (!isRecord(entry) || prompt === null) {
      return entry;
    }
    if (!ids.has(prompt.id)) {
      ids.add(prompt.id);
      return entry;
    }

    changed = true;
    const id = newId();
    ids.add(id);
    return { ...entry, id };
  });

  return { entries: renewed, changed };
}

/**
 * The upgrade pass for Category names, the counterpart of scrubStored: removes
 * Hidden characters from the `name` of raw stored Categories and trims it, as Admission does,
 * and never refuses or shortens a name or drops a malformed entry. Entries with nothing to
 * clean are returned as the same objects.
 *
 * Cleaning can make two names the same (`Work` and `Work` + U+200B, or ` Work`); Categories
 * never share a name, so planCategoryMerge decides: the first is kept and the later ones are
 * dropped (a name that becomes empty goes to the default Category), and `renames` says where
 * their Prompts, and the default Category, must be re-pointed, which scrubStored and
 * scrubStoredSettings do so that the same write leaves nothing orphaned. Names that were
 * already the same before cleaning are left as they are.
 */
export function scrubStoredCategories(raw: unknown): {
  entries: unknown[];
  changed: boolean;
  renames: ReadonlyMap<string, string>;
} {
  if (!Array.isArray(raw)) {
    return { entries: [], changed: false, renames: NO_RENAMES };
  }

  const names = raw.map((entry: unknown) =>
    isRecord(entry) && typeof entry.name === 'string'
      ? { before: entry.name, after: cleanLabel(entry.name) }
      : undefined
  );
  const plan = planCategoryMerge(names);
  let changed = plan.merged.size > 0;

  const entries = raw.flatMap((entry: unknown, index: number) => {
    const name = names[index];
    if (!isRecord(entry) || name === undefined) {
      return [entry];
    }
    if (plan.merged.has(index)) {
      return [];
    }
    if (name.after === name.before) {
      return [entry];
    }

    changed = true;
    return [{ ...entry, name: name.after }];
  });

  return { entries, changed, renames: plan.renames };
}

/**
 * The upgrade pass for the settings: the default Category names a Category, so it is
 * cleaned of Hidden characters, trimmed, and re-pointed through the same merges as the Prompts
 * (one that becomes empty names the default Category). Never refuses; anything that is not a
 * settings object with a string defaultCategory, or one with nothing to change, is returned as
 * the same value.
 */
export function scrubStoredSettings(
  raw: unknown,
  renames: ReadonlyMap<string, string>
): { settings: unknown; changed: boolean } {
  if (!isRecord(raw) || typeof raw.defaultCategory !== 'string') {
    return { settings: raw, changed: false };
  }

  const defaultCategory = scrubCategoryReference(raw.defaultCategory, renames);
  if (defaultCategory === raw.defaultCategory) {
    return { settings: raw, changed: false };
  }

  return { settings: { ...raw, defaultCategory }, changed: true };
}

/**
 * Reads the value stored under the prompts key: the one definition of a stored Prompt,
 * shared by StorageManager and the content script. Pure; reading never writes.
 */
export function readPrompts(raw: unknown): StoredPrompt[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.flatMap((entry: unknown) => {
    const prompt = readPrompt(entry);
    return prompt ? [prompt] : [];
  });
}

/**
 * A Prompt whose text has just been through Admission. Only the routes below make one,
 * and StorageManager's write accepts only these, so a route that skips Admission does
 * not compile. A StoredPrompt is not an AdmittedPrompt.
 */
export declare class AdmittedPrompt extends StoredPrompt {
  private readonly _admitted: never;
}

export type PromptAdmission = { ok: true; prompt: AdmittedPrompt } | { ok: false; errors: Refusals };

/** The only place an AdmittedPrompt value is made. */
function mintAdmitted(fields: StoredFields): AdmittedPrompt {
  return fields as unknown as AdmittedPrompt;
}

/**
 * Thrown by the write path when a route is refused. It is an AppError (a validation
 * error), so the existing error handling in PromptManager and the hooks passes it through.
 */
export class AdmissionRefusedError extends Error implements AppError {
  readonly type: ErrorType = 'VALIDATION_ERROR';
  readonly details: Refusals;

  constructor(readonly errors: Refusals) {
    super(
      Object.values(errors)
        .flatMap((refusal) => (refusal ? [refusal.message] : []))
        .join('; ')
    );
    this.name = 'AdmissionRefusedError';
    this.details = errors;
  }
}

/** Create: admits the text and stamps the new Prompt with the given id and time. */
export function admitNew(text: PromptText, stamp: { id: string; now: number }): PromptAdmission {
  const admission = admit(text);
  if (!admission.ok) {
    return admission;
  }

  return {
    ok: true,
    prompt: mintAdmitted({
      ...admission.text,
      id: stamp.id,
      createdAt: stamp.now,
      updatedAt: stamp.now,
      usageCount: 0,
      lastUsedAt: stamp.now
    })
  };
}

/**
 * Edit: admits the patch. Text the patch does not touch is carried over as stored: it is
 * not checked against the limits again (a legacy over-limit Prompt stays editable), but
 * it is cleaned of Hidden characters so an AdmittedPrompt never contains any.
 */
export function admitEdit(current: StoredPrompt, patch: PromptTextPatch, now: number): PromptAdmission {
  const admission = admit(patch);
  if (!admission.ok) {
    return admission;
  }

  return {
    ok: true,
    prompt: mintAdmitted({
      id: current.id,
      title: admission.text.title ?? removeHiddenCharacters(current.title),
      content: admission.text.content ?? removeHiddenCharacters(current.content),
      category: admission.text.category ?? removeHiddenCharacters(current.category),
      createdAt: current.createdAt,
      updatedAt: now,
      usageCount: current.usageCount,
      lastUsedAt: current.lastUsedAt,
      ...pinOf(current.pinned)
    })
  };
}

/**
 * Restore (Backup): admits the text of a Prompt read from a Backup, keeping its id,
 * usage and timestamps. A timestamp that is missing (0) becomes `now`. When it replaces
 * an existing Prompt (`replacing`), updatedAt is stamped with `now`. A refusal means the
 * restore skips and reports this Prompt and carries on with the rest.
 */
export function admitRestored(
  incoming: StoredPrompt,
  now: number,
  options: { replacing?: boolean } = {}
): PromptAdmission {
  const admission = admit({ title: incoming.title, content: incoming.content, category: incoming.category });
  if (!admission.ok) {
    return admission;
  }

  const createdAt = incoming.createdAt || now;

  return {
    ok: true,
    prompt: mintAdmitted({
      ...admission.text,
      id: incoming.id,
      createdAt,
      updatedAt: options.replacing ? now : incoming.updatedAt || now,
      usageCount: incoming.usageCount,
      lastUsedAt: Math.max(incoming.lastUsedAt, createdAt),
      ...pinOf(incoming.pinned)
    })
  };
}

/**
 * Restore (Backup), the Category a Prompt names: a Backup names it by exact name, but the
 * Library may spell it differently (`Work` for a Backup's `work`), because Category names are
 * unique ignoring case. Returns the stored spelling when the name, once admitted, equals a
 * stored Category's name ignoring case and none exactly; otherwise the name unchanged. Names are
 * compared as Chrome stores them (asStored), so a name that holds a lone surrogate meets the stored
 * one Chrome wrote from it. The default Category counts as stored when it is not, as every Library has
 * it (getCategories writes it when it is missing): `uncategorized` is spelled Uncategorized, never a
 * Category of its own beside it. It never invents a Category, and a name that would be refused is left
 * for the route to refuse.
 * `storedCategories` is the raw stored value, so reading it never writes.
 */
export function matchStoredCategory(name: string, storedCategories: unknown): string {
  const admission = admit({ category: name });
  if (!admission.ok || admission.text.category === undefined) {
    return name;
  }

  const admitted = admission.text.category;
  const stored = Array.isArray(storedCategories)
    ? storedCategories.flatMap((entry: unknown) => (isRecord(entry) && typeof entry.name === 'string' ? [entry.name] : []))
    : [];
  // After the stored names: a name an earlier Release left beside it ignoring case keeps its Prompts
  const storedNames = stored.includes(DEFAULT_CATEGORY) ? stored : [...stored, DEFAULT_CATEGORY];
  if (storedNames.some((stored) => asStored(stored) === admitted)) {
    return name;
  }

  const key = admitted.toLowerCase();
  return storedNames.find((stored) => asStored(stored).toLowerCase() === key) ?? name;
}

/**
 * Admission for the name of a Category whose deletion is undone (restoreCategory): a name the
 * Library held moments before, so it is admitted as the upgrade pass admits a stored name
 * (scrubStoredCategories, planCategoryMerge). It is cleaned of Hidden characters and trimmed, and
 * never shortened. A name over the limit, or one stored as "", which creating a Category refuses but
 * a hand edit or an earlier Release can leave stored, and which the pass keeps, comes back as it
 * was: the Undo gives back what the deletion took, and refused, it would lose the Category
 * (My-Prompt-Manager-1d9p). Those are the only refusals of admit() the Undo lifts: every refusal of
 * "", whatever its reason, and too_long. admit() reports one reason for the name, the first of its
 * checks that fails, so a check added to admit() later refuses the Undo too when it comes before
 * too_long: after it, too_long would hide it for a name over the limit, which the Undo would give
 * back. A check that must refuse "" at the Undo goes here, not in admit(). A name that cleaning
 * empties (" ", U+200B) is refused, as admit() refuses it: the pass would merge that Category into
 * the default Category, where its Prompts stay. Cleaning a clean name changes nothing, so a name the
 * pass cleaned comes back unchanged.
 */
export function readmitCategoryName(name: string): Admission<string> {
  const admission = admit({ category: name });
  if (!admission.ok && name !== '' && admission.errors.category?.reason !== 'too_long') {
    return admission;
  }
  return { ok: true, text: cleanLabel(name) };
}

/** A non-text change that keeps the result typed: counts one use. */
export function recordUse(prompt: StoredPrompt, now: number): StoredPrompt {
  return mintStored({ ...prompt, usageCount: prompt.usageCount + 1, lastUsedAt: now });
}

/**
 * A non-text change that keeps the result typed: pins or unpins the Prompt. Pinning is a
 * personal preference, not an edit, so timestamps and usage stay.
 */
export function togglePin(prompt: StoredPrompt): StoredPrompt {
  return mintStored({ ...prompt, pinned: prompt.pinned !== true });
}

/**
 * A non-text change that keeps the result typed: moves the Prompt to a Category. It is not an
 * edit (a restore or an upgrade that merges or renames a Category re-points its Prompts), so
 * timestamps and usage stay. `category` must be the exact name of a stored Category, admitted
 * when it was stored.
 */
export function repointPrompt(prompt: StoredPrompt, category: string): StoredPrompt {
  return mintStored({ ...prompt, category });
}

/**
 * A non-text change that keeps the result typed: gives the Prompt another id, every other field as it is.
 * Only the Undo of a Category deletion uses it, to give a Prompt back the id it shared with a Prompt before
 * it, which the deletion replaced by one of its own, when storage cannot hold the new one
 * (StorageManager.restoreCategory, My-Prompt-Manager-ejjq).
 */
export function withId(prompt: StoredPrompt, id: string): StoredPrompt {
  return mintStored({ ...prompt, id });
}

/**
 * A non-text change that keeps the result typed: puts back a Prompt that deleting its Category
 * moved to the default Category, when the deletion is undone. The move was not the user's edit,
 * so the Prompt's last edit goes back to `updatedAt`, the one it had before the move.
 */
export function returnPrompt(prompt: StoredPrompt, category: string, updatedAt: number): StoredPrompt {
  return mintStored({ ...prompt, category, updatedAt });
}
