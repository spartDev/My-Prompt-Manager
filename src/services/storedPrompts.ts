import { keyBytes, storedSize } from '../utils/storageQuota';
import { readPrompt, type StoredPrompt } from './promptAdmission';

const commasIn = (entries: number): number => Math.max(0, entries - 1);

/**
 * What a write stores for `prompt`, which a writer made from `read`, the Prompt read from `entry`: the entry with
 * the fields the writer changed, and no other, so a Prompt stored before 1.8.0 that moves to another Category does
 * not take the 47 bytes of its usage fields. The whole Prompt when the entry so changed would not read as
 * `prompt`: a field the entry lacks is read from another (createdAt from updatedAt), and would change with it.
 */
const changedEntry = (entry: unknown, read: StoredPrompt, prompt: StoredPrompt): unknown => {
  const before = new Map<string, unknown>(Object.entries(read));
  const changes = Object.entries(prompt).filter(([field, value]) => value !== before.get(field));
  const changed = { ...(entry as Record<string, unknown>), ...Object.fromEntries(changes) };
  const after = new Map<string, unknown>(Object.entries(readPrompt(changed) ?? {}));
  const fields = Object.entries(prompt);
  return after.size === fields.length && fields.every(([field, value]) => after.get(field) === value) ? changed : prompt;
};

/**
 * The value stored under the prompts key, as a writer under the PROMPTS lock holds it from its read to its write:
 * its Prompts as a reader reads them (`prompts`), and each one's entry as it is stored, which the write puts back
 * to the byte unless the writer changed that Prompt (My-Prompt-Manager-omo9). Every write put back every Prompt as
 * read: in a Library stored before 1.8.0 each Prompt gained its usage fields, 47 bytes, at the first change to any
 * one, so a deletion could add more than it freed and be refused by a full storage, and an edit that shortened its
 * Prompt could take the Prompts past their cap.
 *
 * Immutable: a writer makes the list it writes with `with` or `without`, which count what it adds. Only stored
 * entries and StoredPrompts go in, so what StorageManager writes has been through Admission (ADR-001).
 */
export class StoredPrompts {
  private measured: number | undefined;

  private constructor(
    /** The readable Prompts, as readPrompts reads them, in the stored order */
    readonly prompts: readonly StoredPrompt[],
    /** The entry of each of `prompts`, in the same place */
    private readonly entries: readonly unknown[],
    /** The stored entries that are not readable Prompts, which every write keeps, after the Prompts */
    private readonly unreadable: readonly unknown[],
    /** The bytes a write of this list adds to the one it was made from, as Chrome counts them; negative when it frees some */
    readonly growth: number,
    /** What the next write adds by storing a list where there is none: a list once written, nothing */
    private readonly toList: number,
    measured?: number
  ) {
    this.measured = measured;
  }

  /** The value `stored` under `key`: a value that is not a list, or no key (`undefined`), holds no Prompt, and the write stores a list */
  static read(key: string, stored: unknown): StoredPrompts {
    if (!Array.isArray(stored)) {
      return new StoredPrompts([], [], [], 0, keyBytes(key, []) - keyBytes(key, stored));
    }
    const prompts: StoredPrompt[] = [];
    const entries: unknown[] = [];
    const unreadable: unknown[] = [];
    for (const entry of stored as unknown[]) {
      const prompt = readPrompt(entry);
      if (prompt === null) {
        unreadable.push(entry);
      } else {
        prompts.push(prompt);
        entries.push(entry);
      }
    }
    return new StoredPrompts(prompts, entries, unreadable, 0, 0);
  }

  /** The value a write stores */
  get value(): unknown[] {
    return [...this.entries, ...this.unreadable];
  }

  /**
   * The bytes its Prompts take in Chrome storage, for the Library cap: the entries that are not readable are not
   * counted. Measured whole the first time it is asked for; a list made from this one after that knows its own from
   * it and what changed, so a restore measures the Library once.
   */
  get size(): number {
    this.measured ??= storedSize(this.entries);
    return this.measured;
  }

  /** This list with `prompts` in place of its own: each of its own in its place, changed or not, then the new ones */
  with(prompts: readonly StoredPrompt[]): StoredPrompts {
    let bytes = 0;
    const entries = prompts.map((prompt, index) => {
      if (index >= this.prompts.length) {
        bytes += storedSize(prompt);
        return prompt;
      }
      const stored = this.entries[index];
      if (prompt === this.prompts[index]) {
        return stored;
      }
      const entry = changedEntry(stored, this.prompts[index], prompt);
      bytes += storedSize(entry) - storedSize(stored);
      return entry;
    });
    return this.next(prompts, entries, bytes);
  }

  /** This list without the Prompt at `index` */
  without(index: number): StoredPrompts {
    const others = <T>(list: readonly T[]): T[] => list.filter((_, at) => at !== index);
    return this.next(others(this.prompts), others(this.entries), -storedSize(this.entries[index]));
  }

  /** The list made from this one, whose entries, the commas between them aside, take `bytes` more */
  private next(prompts: readonly StoredPrompt[], entries: readonly unknown[], bytes: number): StoredPrompts {
    const grown = (others: number): number => bytes + commasIn(entries.length + others) - commasIn(this.entries.length + others);
    return new StoredPrompts(
      prompts,
      entries,
      this.unreadable,
      grown(this.unreadable.length) + this.toList,
      0,
      this.measured === undefined ? undefined : this.measured + grown(0)
    );
  }
}
