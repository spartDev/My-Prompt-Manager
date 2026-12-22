import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { promptIdAsRead } from '../../utils/promptIdAsRead';
import { StorageManager } from '../storage';

/**
 * Work deleted, then Undo, with Prompts stored under one id, storage refusing their new ids, while another window edits
 * and deletes them in between (My-Prompt-Manager-idcm, PR #920: Codex 5019981184, Copilot 5020041288, CodeRabbit
 * 5018151706). A deletion takes one Prompt under the id and leaves the others, so the one left can be any of them: the
 * Undo took it for the first, or judged it by its last edit, and moved a Prompt Work never held, left one it did, or
 * gave one the last edit of the other. A Prompt now goes back only when the deletion's record tells that it moved that
 * very Prompt; when it cannot tell, the Prompt stays where it is.
 *
 * Every order, place and fate of the Prompts, against what the test knows of each: its usageCount names it, which no
 * edit, move or Undo changes and the record does not look at.
 */

const SHARED = 'x';
const NOW = 1_700_000_200_000;
const CREATED = 1_700_000_000_000;
const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };

type Fate = 'untouched' | 'edited' | 'edited, clock set back' | 'deleted';
const FATES: readonly Fate[] = ['untouched', 'edited', 'edited, clock set back', 'deleted'];
const PLACES = ['Work', DEFAULT_CATEGORY] as const;
/** When a Prompt is edited, by its fate: after the deletion, or a minute before it, still after the Prompt's last edit */
const EDITED_AT = { 'edited': NOW + 2_000, 'edited, clock set back': NOW - 60_000 } as const;

interface Bearer {
  readonly place: (typeof PLACES)[number];
  readonly fate: Fate;
}

/** How alike the Prompts under the id are: a time of creation each, one for all, or copies of one Prompt, last edit included */
type Alike = 'created apart' | 'created together' | 'copies';

const storedPrompts = async (): Promise<Prompt[]> => ((await chrome.storage.local.get('prompts')).prompts as Prompt[] | undefined) ?? [];
const otherWindow = (): StorageManager => Reflect.construct(StorageManager, []);

const seeded = ({ place }: Bearer, at: number, alike: Alike): Prompt => ({
  id: SHARED,
  title: alike === 'copies' ? 'Copy' : `Prompt ${String(at)}`,
  content: alike === 'copies' ? '  Copy text\n' : `  Text ${String(at)}\n`,
  category: place,
  createdAt: alike === 'created apart' ? CREATED + at : CREATED,
  updatedAt: alike === 'copies' ? CREATED + 1_000 : CREATED + 1_000 * (at + 1),
  usageCount: at + 1,
  lastUsedAt: NOW - 1_000
});

/** Storage refuses any write of the Prompts that brings an id other than the one they share, as when it does not fit */
const refuseNewIds = (): { write: (items: Record<string, unknown>) => Promise<void>; stopRefusing: () => void } => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
  set.mockImplementation((async (items: Record<string, unknown>) => {
    if ((items.prompts as Prompt[] | undefined)?.some(({ id }) => id !== SHARED) === true) {
      throw new Error('Resource::kQuotaBytes quota exceeded');
    }
    await write(items);
  }) as never);
  return { write, stopRefusing: () => { set.mockImplementation(write as never); } };
};

/** Every list of `length` of the values */
const lists = <T,>(values: readonly T[], length: number): T[][] =>
  length === 0 ? [[]] : lists(values, length - 1).flatMap(list => values.map(value => [...list, value]));

/**
 * Work deleted from one window, the fates of its Prompts and of the others under the id from another, a Prompt under
 * the id added by a hand edit first or last, then Undo. Resolves to the Prompts before the Undo and after it
 */
const run = async (bearers: readonly Bearer[], alike: Alike, newcomer?: 'first' | 'last'): Promise<{ seeds: Prompt[]; before: Prompt[]; after: Prompt[] }> => {
  const seeds = bearers.map((bearer, at) => seeded(bearer, at, alike));
  vi.setSystemTime(NOW);
  await chrome.storage.local.set({ categories: [uncategorized, work], prompts: seeds });
  const { write, stopRefusing } = refuseNewIds();
  try {
    const popup = otherWindow();
    const deleted = await popup.deleteCategory('work');

    const panel = otherWindow();
    for (const [at, { fate }] of bearers.entries()) {
      const read = await panel.getPrompts();
      const target = read.find(({ usageCount }) => usageCount === at + 1) as Prompt;
      if (fate === 'deleted') {
        await panel.deletePrompt(SHARED, promptIdAsRead(read, target));
      } else if (fate !== 'untouched') {
        vi.setSystemTime(EDITED_AT[fate]);
        await panel.updatePrompt(SHARED, { content: `Edit ${String(at)}` }, promptIdAsRead(read, target));
      }
    }
    if (newcomer !== undefined) {
      const added: Prompt = { ...seeded({ place: DEFAULT_CATEGORY, fate: 'untouched' }, 8, alike), updatedAt: NOW + 3_000 };
      const now = await storedPrompts();
      await write({ prompts: newcomer === 'first' ? [added, ...now] : [...now, added] });
    }
    const before = await storedPrompts();

    vi.setSystemTime(NOW + 5_000);
    await popup.restoreCategory(deleted);

    return { seeds, before, after: await storedPrompts() };
  } finally {
    stopRefusing();
  }
};

/** A Prompt the deletion moved, back in Work: its edit kept with the edit's time, else its own last edit from before the move */
const backInWork = (before: Prompt, seed: Prompt): Prompt =>
  ({ ...before, category: 'Work', updatedAt: before.updatedAt === NOW ? seed.updatedAt : before.updatedAt });

const named = (bearers: readonly Bearer[]): string =>
  bearers.map(({ place, fate }) => `${place === 'Work' ? 'Work' : 'Uncategorized'} ${fate}`).join(' | ');

const everyCase = (count: number): Bearer[][] =>
  lists(PLACES.flatMap(place => FATES.map(fate => ({ place, fate }))), count);

describe('StorageManager: the Undo of a Category deletion moves back only the Prompts its record tells it moved', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The Prompts after the Undo, each as it must be: one the deletion did not move, as it was; one it moved, back in
   * Work, or, where the record cannot tell it from another (`told` says no), as it was
   */
  const expected = (bearers: readonly Bearer[], { seeds, before }: { seeds: Prompt[]; before: Prompt[] }, told: (at: number) => boolean): Prompt[] =>
    before.map(prompt => {
      const at = seeds.findIndex(({ usageCount }) => usageCount === prompt.usageCount);
      return at !== -1 && bearers[at].place === 'Work' && told(at) ? backInWork(prompt, seeds[at]) : prompt;
    });

  describe('two Prompts under the id, created apart: each one moved goes back, whatever became of the other', () => {
    it.each(everyCase(2).map(bearers => [named(bearers), bearers] as const))('%s', async (_name, bearers) => {
      const ran = await run(bearers, 'created apart');

      expect(ran.after).toEqual(expected(bearers, ran, () => true));
    });
  });

  // Created in one millisecond, an edited Prompt is told from the other while both are there, by the stored order. Once
  // the other is deleted, it may be either: it goes back when both were moved, and stays when one was not
  describe('two Prompts under the id, created together: one edited, the other deleted, goes back only when both were moved', () => {
    it.each(everyCase(2).map(bearers => [named(bearers), bearers] as const))('%s', async (_name, bearers) => {
      const ran = await run(bearers, 'created together');

      const eachMoved = bearers.every(({ place }) => place === 'Work');
      const oneDeleted = bearers.some(({ fate }) => fate === 'deleted');
      expect(ran.after).toEqual(expected(bearers, ran, at => eachMoved || !oneDeleted || bearers[at].fate === 'untouched'));
    });
  });

  describe('copies of one Prompt under the id, with one last edit', () => {
    it.each(everyCase(2).map(bearers => [named(bearers), bearers] as const))('%s', async (_name, bearers) => {
      const ran = await run(bearers, 'copies');

      const eachMoved = bearers.every(({ place }) => place === 'Work');
      const oneDeleted = bearers.some(({ fate }) => fate === 'deleted');
      expect(ran.after).toEqual(expected(bearers, ran, at => eachMoved || !oneDeleted || bearers[at].fate === 'untouched'));
    });
  });

  it('copies of one Prompt with a last edit of their own, both moved, one deleted: which is left cannot be told, nor its last edit, and it stays', async () => {
    const [one, two] = [CREATED + 1_000, CREATED + 2_000].map((updatedAt, at): Prompt => (
      { ...seeded({ place: 'Work', fate: 'untouched' }, 0, 'copies'), updatedAt, usageCount: at + 1 }));
    vi.setSystemTime(NOW);
    await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [one, two] });
    refuseNewIds();
    const popup = otherWindow();
    const deleted = await popup.deleteCategory('work');
    await otherWindow().deletePrompt(SHARED, { bearers: 2, rank: 0, createdAt: CREATED });
    const before = await storedPrompts();

    await popup.restoreCategory(deleted);

    expect(await storedPrompts()).toEqual(before);
    expect((await chrome.storage.local.get('categories')).categories).toEqual([uncategorized, work]);
  });

  // Apart, given Moved's text of the deletion by an edit at the very time of the move, on a clock set back, passes for
  // Moved, edited since: no way takes the two for the ones recorded, and with none added, neither is told
  it.each([
    { label: 'the moved one first', places: ['Work', DEFAULT_CATEGORY] },
    { label: 'the moved one second', places: [DEFAULT_CATEGORY, 'Work'] }
  ] as const)('two created together, the moved one edited, the other given its text at the time of the move ($label): both stay (CodeRabbit 5021044580)', async ({ places }) => {
    const prompts = places.map((place, at) => seeded({ place, fate: 'untouched' }, at, 'created together'));
    const moved = places.indexOf('Work');
    const { title, content } = prompts[moved];
    vi.setSystemTime(NOW);
    await chrome.storage.local.set({ categories: [uncategorized, work], prompts });
    refuseNewIds();
    const popup = otherWindow();
    const deleted = await popup.deleteCategory('work');
    const panel = otherWindow();
    vi.setSystemTime(NOW + 2_000);
    await panel.updatePrompt(SHARED, { content: 'Edited' }, { bearers: 2, rank: moved, createdAt: CREATED });
    vi.setSystemTime(NOW);
    await panel.updatePrompt(SHARED, { title, content }, { bearers: 2, rank: 1 - moved, createdAt: CREATED });
    const before = await storedPrompts();
    vi.setSystemTime(NOW + 5_000);

    await popup.restoreCategory(deleted);

    expect(await storedPrompts()).toEqual(before);
    expect((await chrome.storage.local.get('categories')).categories).toEqual([uncategorized, work]);
  });

  describe('two Prompts under the id, and a third added since by a hand edit, in Uncategorized: it stays, and each one moved goes back', () => {
    it.each(everyCase(2).flatMap(bearers => (['first', 'last'] as const).map(newcomer => [newcomer, named(bearers), bearers] as const)))(
      'the third %s: %s', async (newcomer, _name, bearers) => {
        const ran = await run(bearers, 'created apart', newcomer);

        expect(ran.after).toEqual(expected(bearers, ran, () => true));
      });
  });

  // Of three created together, two recorded: only those as the deletion left them can be told from the one added
  describe('two Prompts under the id, and a third, created with them, added since by a hand edit: it stays, and so does one edited', () => {
    it.each(everyCase(2).filter(bearers => bearers.every(({ fate }) => fate !== 'deleted'))
      .flatMap(bearers => (['first', 'last'] as const).map(newcomer => [newcomer, named(bearers), bearers] as const)))(
      'the third %s: %s', async (newcomer, _name, bearers) => {
        const ran = await run(bearers, 'created together', newcomer);

        expect(ran.after).toEqual(expected(bearers, ran, at => bearers[at].fate === 'untouched'));
      });
  });

  // Every place and fate of three: created apart, each one moved goes back. Created together, or copies, none the
  // deletion did not move changes, and one it moved is back as it was in Work or stays as it is
  describe.each(['created apart', 'created together', 'copies'] as const)('three Prompts under the id, %s', (alike) => {
    it.each(lists(PLACES, 3).map(places => ({ label: places.join(', '), places })))('$label: every fate of each', async ({ places }) => {
      for (const fates of lists(FATES, 3)) {
        const bearers = places.map((place, at): Bearer => ({ place, fate: fates[at] }));
        const ran = await run(bearers, alike);

        const wanted = expected(bearers, ran, () => true);
        expect(ran.after, named(bearers)).toHaveLength(ran.before.length);
        for (const [at, prompt] of ran.after.entries()) {
          if (alike === 'created apart' || !fates.includes('deleted')) {
            expect(prompt, named(bearers)).toEqual(wanted[at]);
          } else {
            expect([wanted[at], ran.before[at]], named(bearers)).toContainEqual(prompt);
          }
        }
      }
    });
  });
});
