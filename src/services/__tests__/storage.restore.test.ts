import { v4 as uuidv4 } from 'uuid';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { pauseWrite, settle } from '../../test/utils/storageGates';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { QUOTA_THRESHOLDS } from '../../utils/storageQuota';
import { PROMPT_LIMITS } from '../promptAdmission';
import type { StorageManager } from '../storage';

// storedSize as it is, counted: a call given a list measures the whole Library
vi.mock('../../utils/storageQuota', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageQuota')>();
  return { ...actual, storedSize: vi.fn(actual.storedSize) };
});

/**
 * StorageManager over the counted storedSize. src/test/setup.ts loaded StorageManager before this
 * file's mock, bound to the storedSize it does not count: a module graph loaded afresh binds the
 * counted one. One import after another: imported together, StorageManager can load the original
 * module instead of the mock, and the storedSize returned here counts none of its measures.
 */
const loadStorage = async () => {
  vi.resetModules();
  const { StorageManager } = await import('../storage');
  const { storedSize } = await import('../../utils/storageQuota');
  return { StorageManager, storedSize: vi.mocked(storedSize) };
};

type Loaded = Awaited<ReturnType<typeof loadStorage>>;

/** The cap on the bytes the Prompts take, StorageManager's MAX_TOTAL_SIZE, and its refusal */
const CAP = 8_000_000;
const CAP_REFUSAL = 'Storage quota exceeded. Please delete old prompts to free up space.';

const chinese = (length: number): string => '中'.repeat(length);

/**
 * The time set by the tests that fake the clock: a restore stamps a Prompt that replaces another with it
 * (admitRestored). Chrome writes it in as many bytes as the time buildPrompt gives the Library's Prompts,
 * 1.7966881e+12 and 1.7356896e+12 (storedSize counts each as Chrome writes it, My-Prompt-Manager-7cnp), so
 * the stamp changes no Prompt's size and the bytes below are those of the text and the Categories
 */
const NOW = new Date('2026-12-08T00:01:40Z').getTime();

/**
 * Restoring a Backup's Prompts in one batch, importPrompts (My-Prompt-Manager-2vxm): the Library is
 * measured once, and each Prompt is admitted, checked against the cap and the quota, and written as
 * a restore of that Prompt alone, which measures the whole Library, does it, so the same Backup is
 * restored or refused as one Prompt at a time, with the same message.
 */
describe('StorageManager.importPrompts, a Backup restored in one batch', () => {
  let loaded: Loaded;

  /** A StorageManager of its own context: its own memory, the shared storage (and locks, when installed) */
  const context = (): StorageManager => Reflect.construct(loaded.StorageManager, []);

  const storedPrompts = async (): Promise<unknown[]> => (await chrome.storage.local.get('prompts')).prompts as unknown[];

  /** The bytes the Prompts and the Categories take in Chrome storage: each key and its JSON, as getBytesInUse counts them */
  const storedBytes = async (): Promise<number> => {
    const { prompts, categories } = await chrome.storage.local.get(['prompts', 'categories']);
    return 'prompts'.length + loaded.storedSize(prompts) + 'categories'.length + loaded.storedSize(categories);
  };

  /**
   * The bytes of the Category Restored as a restore creates it: a UUID and the name. The list of
   * Categories, which holds the default one, gains those and the comma before it.
   */
  const created = (): number => loaded.storedSize({ id: uuidv4(), name: 'Restored' });

  /**
   * A Library of one Prompt of `length` characters in the default Category, and a Backup that replaces
   * it with Body in `category`, by default Restored, a Category the Library does not have. Returns them
   * with the Prompt as the restore stores it, and the bytes it frees: those of the Prompt it replaces,
   * less its own.
   */
  const shrinking = (length: number, category = 'Restored') => {
    const library = [buildPrompt({ id: 'shrinks', title: 'Shrinks', content: 'x'.repeat(length) })];
    const backup = [buildPrompt({ id: 'shrinks', title: 'Shrinks', content: 'Body', category })];
    // A restore stamps the Prompt it replaces with the time it is restored (admitRestored)
    const restored = { ...backup[0], updatedAt: NOW };
    return { library, backup, restored, freed: loaded.storedSize(library[0]) - loaded.storedSize(restored) };
  };

  interface Outcome {
    imported: string[];
    refused: string[];
    stopped: unknown;
  }

  /** Restores `backup` through importPrompts, as Settings restores one: the ids imported and refused, and the error that stopped it */
  const restoreInOneBatch = async (manager: StorageManager, backup: readonly Prompt[]): Promise<Outcome> => {
    const outcome: Outcome = { imported: [], refused: [], stopped: undefined };
    try {
      await manager.importPrompts(backup, {
        imported: (prompt) => { outcome.imported.push(prompt.id); },
        refused: (prompt) => { outcome.refused.push(prompt.id); }
      });
    } catch (error) {
      outcome.stopped = error;
    }
    return outcome;
  };

  /**
   * Restores `backup` one Prompt at a time, each a Backup of its own through importPrompts, as
   * Settings restored a Backup before 2vxm: each restore reads and measures the whole Library for
   * the cap, as every restore did before. The first error that is not a refusal stops it.
   */
  const restoreOneAtATime = async (manager: StorageManager, backup: readonly Prompt[]): Promise<Outcome> => {
    const outcome: Outcome = { imported: [], refused: [], stopped: undefined };
    for (const prompt of backup) {
      const alone = await restoreInOneBatch(manager, [prompt]);
      outcome.imported.push(...alone.imported);
      outcome.refused.push(...alone.refused);
      if (alone.stopped !== undefined) {
        outcome.stopped = alone.stopped;
        return outcome;
      }
    }
    return outcome;
  };

  beforeAll(async () => {
    loaded = await loadStorage();
  });

  beforeEach(async () => {
    await chrome.storage.local.set({
      prompts: [],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
  });

  // AC1: the measure that made a restore cost the square of its size. Each Prompt still writes the
  // whole Library, which the storage fake copies at each read and write: 1.9 to 2.0 s at loads of 16
  // to 20 on 10 cores. Raised for loads of 236 to 575, at which the 150-Prompt restore of
  // storage.test.ts ran up to 21 times slower than at a load of 22 (My-Prompt-Manager-lb0v).
  it('takes the pin off a pinned Prompt when a Backup edited by hand holds a pin that is not true or false', async () => {
    const pinned = buildPrompt({ id: 'pinned', pinned: true });
    await chrome.storage.local.set({ prompts: [pinned] });
    const backup = { ...pinned, title: 'Restored', pinned: 'yes' } as unknown as Prompt;

    const outcome = await restoreInOneBatch(context(), [backup]);

    expect(outcome).toEqual({ imported: ['pinned'], refused: [], stopped: undefined });
    const [restored] = await storedPrompts();
    expect(restored).toMatchObject({ id: 'pinned', title: 'Restored' });
    expect(restored).not.toHaveProperty('pinned');
  });

  it('measures the Library once for a Backup of 1000 Prompts, and each restored Prompt a bounded number of times', { timeout: 60_000 }, async () => {
    const library = Array.from({ length: 50 }, (_, i) => buildPrompt({ id: `library-${String(i)}`, title: `Library ${String(i)}` }));
    await chrome.storage.local.set({ prompts: library });
    const backup = Array.from({ length: 1000 }, (_, i) =>
      // The first ten replace a Prompt of the Library, with a longer content
      buildPrompt({ id: i < 10 ? `library-${String(i)}` : `backup-${String(i)}`, title: `Backup ${String(i)}`, content: `Restored content ${String(i)}` })
    );
    loaded.storedSize.mockClear();

    const outcome = await restoreInOneBatch(context(), backup);

    expect(outcome).toEqual({ imported: backup.map((prompt) => prompt.id), refused: [], stopped: undefined });
    expect(await storedPrompts()).toHaveLength(1040);
    const measured = loaded.storedSize.mock.calls.map(([value]) => value);
    // One list measured, the Library with the batch's first Prompt in the place of its own
    expect(measured.filter((value) => Array.isArray(value)).map((list) => list.length)).toEqual([library.length]);
    // Each Prompt restored measured once, and the one it replaces once: the work grows as the
    // Backup does. Measuring the Library at each Prompt went through about 550,000 Prompts here.
    const promptsMeasured = measured.reduce<number>((count, value) => count + (Array.isArray(value) ? value.length : 1), 0);
    expect(promptsMeasured).toBe(library.length + backup.length + 10);
  });

  describe('at the Library cap', () => {
    // 120 Prompts of 19,000 Chinese characters, 3 bytes each: 6.9 MB stored
    const library = Array.from({ length: 120 }, (_, i) =>
      buildPrompt({ id: `library-${String(i)}`, title: `Library ${String(i)}`, content: chinese(19_000) })
    );

    /**
     * A Backup that takes the Library to `total` bytes, through every case of a restore: Prompts
     * added, one that replaces a Prompt of the Library with a longer one and one with a shorter one,
     * one Admission refuses (skipped) and one in a Category the Library does not have (created).
     * Its last Prompt's content sets the size. Returns it with the Library it restores to.
     */
    const backupTo = (total: number): { backup: Prompt[]; restored: Prompt[] } => {
      const backup: Prompt[] = [
        ...Array.from({ length: 19 }, (_, i) =>
          buildPrompt({ id: `backup-${String(i)}`, title: `Backup ${String(i)}`, content: chinese(19_000) })
        ),
        buildPrompt({ id: 'library-0', title: 'Library 0, longer', content: chinese(19_500) }),
        buildPrompt({ id: 'library-1', title: 'Library 1, shorter', content: 'Shorter' }),
        buildPrompt({ id: 'too-long', title: 'Too long', content: 'x'.repeat(PROMPT_LIMITS.content + 1) }),
        buildPrompt({ id: 'in-restored', title: 'In a new Category', category: 'Restored', content: chinese(19_000) }),
        buildPrompt({ id: 'last', title: 'Last', content: '' })
      ];
      // A Prompt that replaces one of the Library is edited now, and keeps its place
      const restoredFrom = (prompts: readonly Prompt[]): Prompt[] => [
        ...library.map((stored) => {
          const replacement = prompts.find((prompt) => prompt.id === stored.id);
          return replacement ? { ...replacement, updatedAt: NOW } : stored;
        }),
        ...prompts.filter((prompt) => prompt.id !== 'too-long' && !library.some((stored) => stored.id === prompt.id))
      ];

      // The bytes the last Prompt's content must take: 3 per Chinese character, 1 per ASCII one
      const fill = total - loaded.storedSize(restoredFrom(backup));
      expect(fill).toBeGreaterThan(0);
      expect(Math.floor(fill / 3) + (fill % 3)).toBeLessThanOrEqual(PROMPT_LIMITS.content);
      backup[backup.length - 1] = { ...backup[backup.length - 1], content: chinese(Math.floor(fill / 3)) + 'x'.repeat(fill % 3) };
      return { backup, restored: restoredFrom(backup) };
    };

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      await chrome.storage.local.set({ prompts: library });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // Each Prompt writes the whole Library, 8 MB, which the storage fake copies at each read and write,
    // and one at a time each Prompt measures it too: 0.14 to 0.25 s in one batch, 0.51 to 0.55 s one
    // at a time, at loads of 16 to 20 on 10 cores. Raised for loads of 236 to 575, at which the
    // 150-Prompt restore of storage.test.ts ran up to 21 times slower than at a load of 22
    // (My-Prompt-Manager-lb0v).
    describe.each([
      ['in one batch', restoreInOneBatch],
      ['one Prompt at a time, each a Backup of its own that measures the whole Library as before', restoreOneAtATime]
    ])('restored %s', (_route, restore) => {
      it('restores a Backup that takes the Library to the cap exactly, skipping the Prompt Admission refuses', { timeout: 30_000 }, async () => {
        const { backup, restored } = backupTo(CAP);

        const outcome = await restore(context(), backup);

        expect(outcome).toEqual({
          imported: backup.filter((prompt) => prompt.id !== 'too-long').map((prompt) => prompt.id),
          refused: ['too-long'],
          stopped: undefined
        });
        const stored = await storedPrompts();
        expect(stored).toEqual(restored);
        expect(loaded.storedSize(stored)).toBe(CAP);
      });

      it('refuses the Prompt that takes the Library one byte past the cap, with the same message, keeping those restored before it', { timeout: 30_000 }, async () => {
        const { backup, restored } = backupTo(CAP + 1);

        const outcome = await restore(context(), backup);

        expect(outcome.imported).toEqual(backup.filter((prompt) => !['too-long', 'last'].includes(prompt.id)).map((prompt) => prompt.id));
        expect(outcome.refused).toEqual(['too-long']);
        expect(outcome.stopped).toMatchObject({
          type: 'STORAGE_QUOTA_EXCEEDED',
          message: CAP_REFUSAL,
          details: { total: CAP + 1, max: CAP }
        });
        expect(await storedPrompts()).toEqual(restored.filter((prompt) => prompt.id !== 'last'));
      });

      // A Library an earlier Release let past the cap: before My-Prompt-Manager-58z it counted 2 bytes
      // for a Chinese character Chrome stores in 3. A Prompt that shrinks takes no room, so only one
      // that grows is checked against the cap, as an edit is (storage.test.ts)
      it('takes a Prompt that shrinks one of a Library already past the cap, which stays past it', async () => {
        // 141 Prompts of 19,000 Chinese characters: 8.06 MB stored, 64 KB past the cap
        const pastTheCap = Array.from({ length: 141 }, (_, i) =>
          buildPrompt({ id: `library-${String(i)}`, title: `Library ${String(i)}`, content: chinese(19_000) })
        );
        await chrome.storage.local.set({ prompts: pastTheCap });
        const shorter = buildPrompt({ id: 'library-0', title: 'Library 0, shorter', content: chinese(18_000) });
        const restored = [{ ...shorter, updatedAt: NOW }, ...pastTheCap.slice(1)];
        expect(loaded.storedSize(restored)).toBeGreaterThan(CAP);

        const outcome = await restore(context(), [shorter]);

        expect(outcome).toEqual({ imported: ['library-0'], refused: [], stopped: undefined });
        expect(await storedPrompts()).toEqual(restored);
      });
    });
  });

  // Chrome's quota, apart from the cap: what Chrome counts in use (getBytesInUse) against QUOTA_BYTES.
  // The storage fake counts 1 KB per key, so the usage is mocked.
  describe('with Chrome storage 97.5% full, 26 KB under the extension\'s 98% threshold (QUOTA_THRESHOLDS.DANGER)', () => {
    const FULL = 0.975;
    const usage = (): number => FULL * chrome.storage.local.QUOTA_BYTES;
    /** The bytes a write may add before Chrome storage passes QUOTA_THRESHOLDS.DANGER: 26,214 */
    const room = (): number => (QUOTA_THRESHOLDS.DANGER - FULL) * chrome.storage.local.QUOTA_BYTES;

    beforeEach(() => {
      // The Prompt sizes below are set for the storage fake's 5 MiB: at Chrome's 10 MiB the room is
      // 52 KB, the first two cases would fail as if the quota were not checked, the four others at their premise
      expect(chrome.storage.local.QUOTA_BYTES, 'the storage fake\'s QUOTA_BYTES (src/test/setup.ts), which the Prompt sizes of these tests are set for').toBe(5_242_880);
      // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
      const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
      vi.mocked(getBytesInUse).mockResolvedValue(usage());
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // The heavy Prompt's 10,000 Chinese characters, 3 bytes each, store 30 KB: past the 26 KB left
    it.each<[string, Prompt[]]>([
      ['a new Prompt', []],
      ['a Prompt that replaces a shorter one', [buildPrompt({ id: 'heavy', title: 'Heavy', content: 'Short' })]]
    ])('stops when %s takes Chrome storage past the threshold, keeping the Prompts restored before it', async (_case, library) => {
      await chrome.storage.local.set({ prompts: library });
      const backup = ['before', 'heavy', 'after'].map((id) =>
        buildPrompt({ id, title: id, content: id === 'heavy' ? chinese(10_000) : 'Body' })
      );

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome.imported).toEqual(['before']);
      expect(outcome.refused).toEqual([]);
      expect(outcome.stopped).toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: { currentUsage: usage(), totalQuota: chrome.storage.local.QUOTA_BYTES }
      });
      expect(await storedPrompts()).toEqual([...library, backup[0]]);
    });

    // A Prompt that replaces one counts against the quota by what it adds, not by all it stores:
    // 10,000 Chinese characters for 9,700 add 900 bytes, though the Prompt stores 30 KB
    it('restores a Prompt that replaces one almost as long, whose growth fits under the threshold though its full size does not', async () => {
      const library = [buildPrompt({ id: 'heavy', title: 'heavy', content: chinese(9_700) })];
      await chrome.storage.local.set({ prompts: library });
      const backup = ['before', 'heavy', 'after'].map((id) =>
        buildPrompt({ id, title: id, content: id === 'heavy' ? chinese(10_000) : 'Body' })
      );
      expect(loaded.storedSize(backup[1]) - loaded.storedSize(library[0])).toBeLessThan(room());
      expect(loaded.storedSize(backup[1])).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome).toEqual({ imported: ['before', 'heavy', 'after'], refused: [], stopped: undefined });
      // A restore stamps every Prompt it replaces with the time it is restored (admitRestored)
      expect(await storedPrompts()).toEqual([{ ...backup[1], updatedAt: NOW }, backup[0], backup[2]]);
    });

    // A Prompt that shrinks the one it replaces adds nothing, so nothing counts against the quota:
    // Short for 10,000 Chinese characters frees 30 KB, more than the 26 KB of room
    it('restores a Prompt that shrinks the one it replaces by more than the room left', async () => {
      const library = [buildPrompt({ id: 'heavy', title: 'heavy', content: chinese(10_000) })];
      await chrome.storage.local.set({ prompts: library });
      const backup = ['before', 'heavy', 'after'].map((id) =>
        buildPrompt({ id, title: id, content: id === 'heavy' ? 'Short' : 'Body' })
      );
      expect(loaded.storedSize(library[0]) - loaded.storedSize(backup[1])).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome).toEqual({ imported: ['before', 'heavy', 'after'], refused: [], stopped: undefined });
      expect(await storedPrompts()).toEqual([{ ...backup[1], updatedAt: NOW }, backup[0], backup[2]]);
    });

    // The Category a restore creates is written with the Prompt, and counts against the quota with it.
    // The heavy Prompt adds 26,185 bytes when new, the comma before it included, 26,180 when it replaces
    // Short: under the 26,214 of room, but not with the 64 its new Category, Restored, adds
    it.each<[string, Prompt[], number]>([
      ['a new Prompt', [], 8_670],
      ['a Prompt that replaces a shorter one', [buildPrompt({ id: 'heavy', title: 'Heavy', content: 'Short' })], 8_730]
    ])('stops when %s fits under the threshold but the Category it creates does not, keeping the Prompts restored before it', async (_case, library, length) => {
      await chrome.storage.local.set({ prompts: library });
      const backup = ['before', 'heavy', 'after'].map((id) =>
        id === 'heavy'
          ? buildPrompt({ id, title: id, content: chinese(length), category: 'Restored' })
          : buildPrompt({ id, title: id, content: 'Body' })
      );
      // What the Prompt adds to the list of Prompts: itself, less the Prompt it replaces if any; a new one
      // comes after `before`, and the comma between them. And what the Category adds to the list of
      // Categories: Restored as a restore creates it, a UUID and the name, and the comma before it
      const replaced = library.reduce((bytes, stored) => bytes + loaded.storedSize(stored), 0);
      const comma = library.length > 0 ? 0 : 1;
      const added = loaded.storedSize(backup[1]) - replaced + comma;
      expect(added).toBeLessThan(room());
      expect(added + created() + 1).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome.imported).toEqual(['before']);
      expect(outcome.refused).toEqual([]);
      expect(outcome.stopped).toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: { estimatedSize: added + created() + 1, currentUsage: usage(), totalQuota: chrome.storage.local.QUOTA_BYTES }
      });
      expect(await storedPrompts()).toEqual([...library, backup[0]]);
      expect((await chrome.storage.local.get('categories')).categories).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }]);
    });
  });

  // A few dozen bytes from the threshold, a Category's 63 bytes count. A Prompt that replaces a longer
  // one adds nothing by itself; with the Category it creates, it adds the Category and the comma before
  // it in the list of Categories, less the bytes it frees. The quota counts just that
  // (My-Prompt-Manager-0trg): not nothing, not the Category without its comma, and not the bytes freed
  // counted as added
  describe('with Chrome storage 40 bytes under the extension\'s 98% threshold (QUOTA_THRESHOLDS.DANGER)', () => {
    /** 40 bytes under the most Chrome storage may hold without passing QUOTA_THRESHOLDS.DANGER: 5,137,982 */
    const usage = (): number => Math.floor(QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES) - 40;
    /** The bytes a write may add before Chrome storage passes QUOTA_THRESHOLDS.DANGER: 40.4, so 40 fit and 41 do not */
    const room = (): number => QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES - usage();

    beforeEach(() => {
      // The threshold falls 0.4 byte past a whole byte at the storage fake's 5 MiB (5,138,022.4). At a
      // quota where it falls on a whole byte, whether a write that reaches it exactly goes through would
      // turn on the rounding of the threshold's division
      expect(chrome.storage.local.QUOTA_BYTES, 'the storage fake\'s QUOTA_BYTES (src/test/setup.ts), at which the room is 40.4 bytes').toBe(5_242_880);
      expect(created(), 'the Category Restored as a restore creates it, a UUID of 36 characters and the name, which the Prompt lengths below are set for').toBe(63);
      // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
      const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
      vi.mocked(getBytesInUse).mockResolvedValue(usage());
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // The list of Categories gains Restored's 63 bytes and the comma before it, less the 23 the Prompt
    // frees: 41, past the 40.4 of room. Without the comma the quota would count 40, which fits, and
    // the restore would take Chrome storage 0.6 byte past the threshold
    it('stops a Prompt that shrinks the one it replaces but creates a Category, when the Category and the comma before it, less the bytes freed, pass the room left', async () => {
      const { library, backup, freed } = shrinking(22);
      await chrome.storage.local.set({ prompts: library });
      expect(freed).toBeGreaterThan(0);
      expect(created() - freed).toBeLessThan(room());
      expect(created() + 1 - freed).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome.imported).toEqual([]);
      expect(outcome.refused).toEqual([]);
      expect(outcome.stopped).toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: { estimatedSize: created() + 1 - freed, currentUsage: usage(), totalQuota: chrome.storage.local.QUOTA_BYTES }
      });
      expect(await storedPrompts()).toEqual(library);
      expect((await chrome.storage.local.get('categories')).categories).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }]);
    });

    // A stored list of Categories with none in it, which a restore reads as it is, gains Restored's 63
    // bytes alone: less the 23 the Prompt frees, 40, under the 40.4 of room
    it('restores that Prompt when the stored list of Categories is empty, as the list gains the Category without a comma', async () => {
      const { library, backup, restored, freed } = shrinking(22);
      await chrome.storage.local.set({ prompts: library, categories: [] });
      const before = await storedBytes();
      expect(created() - freed).toBeLessThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome).toEqual({ imported: ['shrinks'], refused: [], stopped: undefined });
      expect(await storedPrompts()).toEqual([restored]);
      expect((await chrome.storage.local.get('categories')).categories).toEqual([{ id: expect.any(String), name: 'Restored' }]);
      const grown = (await storedBytes()) - before;
      expect(grown).toBe(created() - freed);
      expect(grown).toBeLessThan(room());
    });

    // 24 bytes freed: the quota counts 40, as many as the restore writes, the Category's comma included,
    // under the 40.4 of room. Counted as added, the 24 bytes freed would take the Category's 64 to 88
    it('restores a Prompt that shrinks the one it replaces and creates a Category, when the Category and the comma before it, less the bytes freed, fit the room left', async () => {
      const { library, backup, restored, freed } = shrinking(23);
      await chrome.storage.local.set({ prompts: library });
      const before = (await chrome.storage.local.get('categories')).categories;
      expect(freed).toBeGreaterThan(0);
      expect(created() + 1 - freed).toBeGreaterThan(0);
      expect(created() + 1 - freed).toBeLessThan(room());
      expect(created() + 1 + freed).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome).toEqual({ imported: ['shrinks'], refused: [], stopped: undefined });
      const prompts = await storedPrompts();
      expect(prompts).toEqual([restored]);
      const categories = (await chrome.storage.local.get('categories')).categories as Category[];
      expect(categories).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }, { id: expect.any(String), name: 'Restored' }]);
      // The Category the restore wrote takes the 63 bytes counted for it, and the list of Categories
      // grows by those and the comma before it, as the quota counts: Chrome storage ends under the threshold
      expect(loaded.storedSize(categories[1])).toBe(created());
      expect(loaded.storedSize(categories) - loaded.storedSize(before)).toBe(created() + 1);
      const grown = loaded.storedSize(categories) - loaded.storedSize(before) + loaded.storedSize(prompts) - loaded.storedSize(library);
      expect(grown).toBe(created() + 1 - freed);
      expect(grown).toBeLessThan(room());
    });
  });

  // A new Prompt adds itself to the stored list of Prompts, and a comma unless that list is empty
  // (My-Prompt-Manager-0trg). Chrome storage here is as many bytes under the threshold as the Prompt
  // takes, and 0.4: the Prompt alone fits, with the comma it does not
  describe('with Chrome storage a new Prompt\'s bytes under the extension\'s 98% threshold (QUOTA_THRESHOLDS.DANGER)', () => {
    const newcomer = buildPrompt({ id: 'newcomer', title: 'Newcomer', content: 'Body' });
    /** The most Chrome storage may hold without passing QUOTA_THRESHOLDS.DANGER, less the new Prompt's bytes */
    const usage = (): number => Math.floor(QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES) - loaded.storedSize(newcomer);
    /** The bytes a write may add before Chrome storage passes QUOTA_THRESHOLDS.DANGER: the new Prompt's, and 0.4 */
    const room = (): number => QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES - usage();

    beforeEach(() => {
      // The 0.4 byte of room past the Prompt's bytes, as in the case 40 bytes under the threshold
      expect(chrome.storage.local.QUOTA_BYTES, 'the storage fake\'s QUOTA_BYTES (src/test/setup.ts), at which the threshold falls 0.4 byte past a whole byte').toBe(5_242_880);
      // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
      const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
      vi.mocked(getBytesInUse).mockResolvedValue(usage());
    });

    it('restores a new Prompt into an empty Library, whose list of Prompts gains the Prompt alone', async () => {
      const before = await storedBytes();

      const outcome = await restoreInOneBatch(context(), [newcomer]);

      expect(outcome).toEqual({ imported: ['newcomer'], refused: [], stopped: undefined });
      expect(await storedPrompts()).toEqual([newcomer]);
      const grown = (await storedBytes()) - before;
      expect(grown).toBe(loaded.storedSize(newcomer));
      expect(grown).toBeLessThan(room());
    });

    // Every write keeps the stored entries that are not readable Prompts, after the Prompts
    // (StoredPrompts): a stored list that holds only such an entry is not empty, and gains the comma
    // between it and the new Prompt
    it.each<[string, unknown[]]>([
      ['a Prompt of the Library', [buildPrompt({ id: 'stored', title: 'Stored', content: 'Body' })]],
      ['only an entry that is not a Prompt, null', [null]],
      ['only an entry that is not a readable Prompt, a title the upgrade pass kept', [{ title: 'Kept by the upgrade pass' }]]
    ])('stops a new Prompt when the stored list of Prompts holds %s, as the list would gain the Prompt and a comma, past the room left', async (_case, library) => {
      await chrome.storage.local.set({ prompts: library });
      // The bytes do not depend on the order: the write puts the Prompt before an unreadable entry
      const added = loaded.storedSize([...library, newcomer]) - loaded.storedSize(library);
      expect(added).toBe(loaded.storedSize(newcomer) + 1);
      expect(added).toBeGreaterThan(room());

      const outcome = await restoreInOneBatch(context(), [newcomer]);

      expect(outcome.imported).toEqual([]);
      expect(outcome.refused).toEqual([]);
      expect(outcome.stopped).toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: { estimatedSize: added, currentUsage: usage(), totalQuota: chrome.storage.local.QUOTA_BYTES }
      });
      expect(await storedPrompts()).toEqual(library);
    });
  });

  // Chrome storage already past the threshold, as other data or a Library an earlier Release let grow
  // can leave it. A Prompt that frees as many bytes as it adds, or more, takes no room: the quota is not
  // checked, and the restore goes through without Chrome storage growing. One that adds a byte more
  // than it frees is checked, and refused
  describe('with Chrome storage already 10,000 bytes past the extension\'s 98% threshold (QUOTA_THRESHOLDS.DANGER)', () => {
    /** 10,000 bytes past the most Chrome storage may hold without passing QUOTA_THRESHOLDS.DANGER: 5,148,022 */
    const usage = (): number => Math.floor(QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES) + 10_000;

    beforeEach(() => {
      expect(created(), 'the Category Restored as a restore creates it, a UUID of 36 characters and the name, which the Prompt lengths below are set for').toBe(63);
      // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
      const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
      vi.mocked(getBytesInUse).mockResolvedValue(usage());
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // Body, 4 characters, for 200 in the same Category frees 196 bytes; in Restored, a Category the
    // restore creates, it frees 201, less the 64 the Category and the comma before it add. For 4 in the
    // same Category it frees and adds nothing; for 63, in Restored, it frees the 64 the Category adds
    it.each<[string, number, string, number]>([
      ['frees bytes', 200, DEFAULT_CATEGORY, -196],
      ['frees more bytes than the Category it creates adds', 200, 'Restored', -137],
      ['is as long as the one it replaces', 4, DEFAULT_CATEGORY, 0],
      ['frees as many bytes as the Category it creates adds, the comma before it included', 63, 'Restored', 0]
    ])('restores a Prompt that %s, Chrome storage not growing', async (_case, length, category, grown) => {
      const { library, backup, restored } = shrinking(length, category);
      await chrome.storage.local.set({ prompts: library });
      const before = await storedBytes();

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome).toEqual({ imported: ['shrinks'], refused: [], stopped: undefined });
      expect(await storedPrompts()).toEqual([restored]);
      expect((await storedBytes()) - before).toBe(grown);
    });

    // Body for 62 characters, in Restored: frees 63, the Category's bytes without the comma before it
    it('stops a Prompt that frees one byte less than the Category it creates adds, the comma before it included, keeping the Library as it was', async () => {
      const { library, backup, freed } = shrinking(62);
      await chrome.storage.local.set({ prompts: library });
      expect(freed).toBe(created());

      const outcome = await restoreInOneBatch(context(), backup);

      expect(outcome.imported).toEqual([]);
      expect(outcome.refused).toEqual([]);
      expect(outcome.stopped).toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        details: { estimatedSize: 1, currentUsage: usage(), totalQuota: chrome.storage.local.QUOTA_BYTES }
      });
      expect(await storedPrompts()).toEqual(library);
      expect((await chrome.storage.local.get('categories')).categories).toEqual([{ id: 'default', name: DEFAULT_CATEGORY }]);
    });
  });

  // The size a batch keeps is good only while it holds the locks: every writer of the Prompts and the
  // Categories, in every context, takes them, and the next batch measures the Library again
  describe('with another context writing the Library', () => {
    let uninstall: () => void;

    beforeEach(() => {
      uninstall = installNavigatorLocks(new FakeLockManager());
    });

    afterEach(() => {
      uninstall();
    });

    it('lands a Prompt the service worker saves during a restore after the whole batch, never between two of its Prompts', async () => {
      const popup = context();
      const worker = context();
      const backup = ['b1', 'b2', 'b3'].map((id) => buildPrompt({ id, title: id }));
      const order: string[] = [];
      const gate = pauseWrite('prompts', 2); // the batch has written b1, and holds b2's write

      const restoring = popup.importPrompts(backup, { imported: (prompt) => { order.push(prompt.id); }, refused: () => undefined });
      await gate.reached;
      const saving = worker.savePrompt({ title: 'Saved meanwhile', content: 'Body', category: DEFAULT_CATEGORY }).then((saved) => {
        order.push('saved');
        return saved;
      });
      await settle();
      expect(order).toEqual(['b1']);

      gate.resume();
      const [, saved] = await Promise.all([restoring, saving]);

      expect(order).toEqual(['b1', 'b2', 'b3', 'saved']);
      expect(await storedPrompts()).toEqual([...backup, saved]);
    });

    // Read before the locks, the batch would hold the Library as it was before the worker's write and
    // write it back without the Prompt saved (My-Prompt-Manager-65zd)
    it('keeps a Prompt the service worker is writing as a restore starts, as the batch reads the Library only once it holds the locks', async () => {
      const popup = context();
      const worker = context();
      const backup = [buildPrompt({ id: 'b1', title: 'b1' })];
      const order: string[] = [];
      const gate = pauseWrite('prompts'); // the worker's save holds its write, under the Prompts' lock

      const saving = worker.savePrompt({ title: 'Saved as the restore starts', content: 'Body', category: DEFAULT_CATEGORY }).then((saved) => {
        order.push('saved');
        return saved;
      });
      await gate.reached;
      const restoring = popup.importPrompts(backup, { imported: (prompt) => { order.push(prompt.id); }, refused: () => undefined });
      await settle();
      expect(order).toEqual([]);

      gate.resume();
      const [saved] = await Promise.all([saving, restoring]);

      expect(order).toEqual(['saved', 'b1']);
      expect(await storedPrompts()).toEqual([saved, ...backup]);
    });

    // Its Categories twin: read before the Categories' lock, the batch would hold the Categories as
    // they were before the side panel's write, and write them back without Research when it creates
    // Play (My-Prompt-Manager-rqtx)
    it('keeps a Category the side panel is writing as a restore that creates one starts, as the batch reads the Categories only once it holds the Categories\' lock', async () => {
      const popup = context();
      const panel = context();
      const backup = [buildPrompt({ id: 'b1', title: 'b1', category: 'Play' })];
      const order: string[] = [];
      const gate = pauseWrite('categories'); // the side panel's save holds its write, under the Categories' lock

      const saving = panel.saveCategory({ name: 'Research' }).then((saved) => {
        order.push('saved');
        return saved;
      });
      await gate.reached;
      const restoring = popup.importPrompts(backup, { imported: (prompt) => { order.push(prompt.id); }, refused: () => undefined });
      await settle();
      expect(order).toEqual([]);

      gate.resume();
      const [saved] = await Promise.all([saving, restoring]);

      expect(order).toEqual(['saved', 'b1']);
      const categories = (await chrome.storage.local.get('categories')).categories as { id: string; name: string }[];
      expect(categories.map((category) => category.name)).toEqual([DEFAULT_CATEGORY, 'Research', 'Play']);
      expect(categories).toContainEqual(saved);
      expect(await storedPrompts()).toEqual(backup);
    });

    // The batch keeps the Categories it read too, and writes them back when it creates one
    it('keeps a Category the side panel saves during a restore that then creates one, as the batch holds the Categories\' lock', async () => {
      const popup = context();
      const panel = context();
      const backup = [buildPrompt({ id: 'b1', title: 'b1' }), buildPrompt({ id: 'b2', title: 'b2', category: 'Play' })];
      const order: string[] = [];
      const gate = pauseWrite('prompts'); // the batch holds b1's write, before b2 creates Play

      const restoring = popup.importPrompts(backup, { imported: (prompt) => { order.push(prompt.id); }, refused: () => undefined });
      await gate.reached;
      const saving = panel.saveCategory({ name: 'Research' }).then((saved) => {
        order.push('saved');
        return saved;
      });
      await settle();
      expect(order).toEqual([]);

      gate.resume();
      const [, saved] = await Promise.all([restoring, saving]);

      expect(order).toEqual(['b1', 'b2', 'saved']);
      const categories = (await chrome.storage.local.get('categories')).categories as { id: string; name: string }[];
      expect(categories.map((category) => category.name)).toEqual([DEFAULT_CATEGORY, 'Play', 'Research']);
      expect(categories).toContainEqual(saved);
      expect(await storedPrompts()).toEqual(backup);
    });

    it('counts toward the cap a Prompt another context saved since the last restore, as the next restore measures the Library again', async () => {
      const popup = context();
      const worker = context();
      // 139 Prompts of 19,000 Chinese characters: 7.9 MB, 54 KB under the cap
      const library = Array.from({ length: 139 }, (_, i) =>
        buildPrompt({ id: `library-${String(i)}`, title: `Library ${String(i)}`, content: chinese(19_000) })
      );
      await chrome.storage.local.set({ prompts: library });
      expect(await restoreInOneBatch(popup, [buildPrompt({ id: 'first-restore', title: 'First restore' })])).toMatchObject({ stopped: undefined });
      const sizeAfterFirst = loaded.storedSize(await storedPrompts());

      const saved = await worker.savePrompt({ title: 'Saved in between', content: 'Body', category: DEFAULT_CATEGORY });
      // A Prompt that fills the room the first restore left, to the byte: it fits only if the Prompt
      // saved in between is not counted
      const room = CAP - sizeAfterFirst - 1 - loaded.storedSize(buildPrompt({ id: 'fills', title: 'Fills', content: '' }));
      const fills = buildPrompt({ id: 'fills', title: 'Fills', content: chinese(Math.floor(room / 3)) + 'x'.repeat(room % 3) });

      const refused = await restoreInOneBatch(popup, [fills]);

      expect(refused.imported).toEqual([]);
      expect(refused.stopped).toMatchObject({ type: 'STORAGE_QUOTA_EXCEEDED', message: CAP_REFUSAL });
      expect((await storedPrompts()).at(-1)).toEqual(saved);

      // Without the Prompt saved in between, the same restore fits the Library to the cap exactly
      await worker.deletePrompt(saved.id);
      expect(await restoreInOneBatch(popup, [fills])).toEqual({ imported: ['fills'], refused: [], stopped: undefined });
      expect(loaded.storedSize(await storedPrompts())).toBe(CAP);
    });
  });

  it('stores each Prompt\'s content Verbatim, its spaces, line breaks and the characters Chrome escapes included', async () => {
    const contents = [
      '  Starts and ends with spaces  ',
      '\nLine one\r\n\tLine two\n\n',
      '<b>Bold</b> & "quoted" \u{2028} \u{2029} \\ /',
      // Joiners, flag tags and the Persian non-joiner, written as code points (the Admission guardrail)
      'Emoji \u{1F469}\u{200D}\u{1F4BB} and \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}, Persian \u{0645}\u{06CC}\u{200C}\u{062E}\u{0648}\u{0627}\u{0647}\u{0645}, Hebrew \u{05E9}\u{05C1}\u{05B8}\u{05DC}\u{05D5}\u{05B9}\u{05DD}'
    ];
    const backup = contents.map((content, i) => buildPrompt({ id: `verbatim-${String(i)}`, title: `Verbatim ${String(i)}`, content }));
    const imported: Prompt[] = [];

    await context().importPrompts(backup, { imported: (prompt) => { imported.push(prompt); }, refused: () => undefined });

    expect(imported.map((prompt) => prompt.content)).toEqual(contents);
    expect(((await storedPrompts()) as Prompt[]).map((prompt) => prompt.content)).toEqual(contents);
  });
});
