import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { getChromeMock } from '../../test/mocks';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { pauseRead, pauseWrite, settle, settledWithin } from '../../test/utils/storageGates';
import { DEFAULT_CATEGORY, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}));

type MessageListener = (
  message: { type: string; data?: Record<string, unknown> },
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => boolean | undefined;

const CLAUDE_TAB = { id: 7, windowId: 3, url: 'https://claude.ai/new', active: true } as chrome.tabs.Tab;

/**
 * Loads the service worker afresh: a context of its own, with its own StorageManager and
 * UsageTracker over the shared chrome.storage and the shared locks. Returns its runtime.onMessage
 * listener.
 */
async function startServiceWorker(): Promise<MessageListener> {
  vi.resetModules();
  const addListener = vi.mocked(getChromeMock().runtime.onMessage.addListener);
  addListener.mockClear();
  await import('../background');
  const listener = addListener.mock.calls[addListener.mock.calls.length - 1]?.[0];
  if (!listener) {
    throw new Error('The service worker did not register a runtime.onMessage listener');
  }
  return listener as unknown as MessageListener;
}

/** The content script on Claude reports an Insertion of the Prompt, as src/content/core/injector.ts does; resolves with the answer */
function insert(worker: MessageListener, promptId: string): Promise<unknown> {
  return new Promise((resolve) => {
    worker(
      { type: 'PROMPT_USAGE_INCREMENT', data: { promptId, platform: 'claude', categoryId: DEFAULT_CATEGORY } },
      { tab: CLAUDE_TAB },
      resolve
    );
  });
}

/** A StorageManager of a context of its own (the popup, the side panel): its own memory, the shared storage and locks */
const context = (): StorageManager => Reflect.construct(StorageManager, []);

const prompt = (id: string): Record<string, unknown> => ({
  id,
  title: `Title ${id}`,
  content: 'Body',
  category: DEFAULT_CATEGORY,
  createdAt: 1,
  updatedAt: 2,
  usageCount: 0,
  lastUsedAt: 1
});

const insertion = (promptId: string): UsageEvent => ({
  promptId,
  timestamp: Date.now() - 1000,
  platform: 'claude',
  categoryId: null
});

/**
 * The service worker counts an Insertion on its Prompt (the Prompt lock), then records its usage event
 * (the usage history lock), never one lock inside the other: Clear All Data takes the Prompt lock
 * before the usage history lock (docs/SERVICES_AND_HOOKS.md, locks), so a count asked for under
 * the usage history lock would wait for a clear that waits for it. The Insertions go through the
 * service worker's own runtime.onMessage listener, as the content script sends them, so a nesting
 * added there, or in what it calls, fails this test.
 */
describe('background: an Insertion counted while Clear All Data runs', () => {
  let uninstall: () => void;

  beforeEach(async () => {
    uninstall = installNavigatorLocks(new FakeLockManager());
    await chrome.storage.local.set({
      prompts: [prompt('p1')],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' },
      [USAGE_STORAGE_KEY]: [insertion('p0')]
    });
  });

  afterEach(() => {
    uninstall();
  });

  it('Clear All Data in the popup, Insertions in the service worker and Packs added in the side panel, all at once, never wait on each other forever', async () => {
    const worker = await startServiceWorker();
    const sidePanel = context();
    const popup = context();
    const { reached, resume } = pauseRead(USAGE_STORAGE_KEY);

    // The service worker records a first Insertion: it has read the usage history, under its lock,
    // and is about to write it
    const first = insert(worker, 'p1');
    await reached;
    // A second Insertion asks for the usage history lock before the clear does: it is next in line
    const second = insert(worker, 'p1');
    await settle();
    // The clear takes the Category, Prompt and settings locks, then waits for the usage history
    // lock, behind both Insertions
    const cleared = popup.clearAllData();
    await settle();
    // Packs wait for the Category lock, then need the Prompt lock
    const packsAdded = sidePanel.addPacks([
      { id: 'product', name: 'Product', color: '#2563EB', defaultSelected: true, prompts: [{ title: 'User story', content: 'Write a user story.' }] }
    ]);
    await settle();
    resume();

    const outcomes = await settledWithin(3000, Promise.allSettled([first, second, cleared, packsAdded]));

    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { success: true } },
      { status: 'fulfilled', value: { success: true } },
      { status: 'fulfilled', value: undefined },
      { status: 'fulfilled', value: expect.objectContaining({ added: 1 }) }
    ]);
    // Both Insertions landed before the clear and are gone; the Packs asked for while it ran landed after it
    expect(await chrome.storage.local.get(USAGE_STORAGE_KEY)).toEqual({});
    expect((await chrome.storage.local.get('prompts')).prompts).toEqual([expect.objectContaining({ title: 'User story' })]);
  });
});

/**
 * A usage event is recorded for a use counted on its Prompt, or one whose count storage refused for lack of room: the
 * Prompt is there and was inserted. A Prompt no longer in the Library, deleted between the opening of the Prompt
 * selector and the Insertion, or cleared, has no use to record: its event stayed in Analytics, for a Prompt that no
 * longer exists (My-Prompt-Manager-j89d).
 */
describe('background: the usage event of an Insertion follows its count (My-Prompt-Manager-j89d)', () => {
  let uninstall: () => void;

  beforeEach(async () => {
    uninstall = installNavigatorLocks(new FakeLockManager());
    await chrome.storage.local.set({
      prompts: [prompt('p1')],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
  });

  afterEach(() => {
    uninstall();
  });

  const stored = async (key: string): Promise<unknown> => (await chrome.storage.local.get(key))[key];

  it('a Prompt no longer in the Library: refused, no event recorded', async () => {
    const worker = await startServiceWorker();

    expect(await insert(worker, 'gone')).toEqual({ success: false, error: expect.any(String) });
    await settle();

    expect(await stored(USAGE_STORAGE_KEY)).toBeUndefined();
    expect(await stored('prompts')).toEqual([prompt('p1')]);
  });

  it('a Prompt of the Library: its use counted and its event recorded', async () => {
    const worker = await startServiceWorker();

    expect(await insert(worker, 'p1')).toEqual({ success: true });

    expect(await stored('prompts')).toEqual([expect.objectContaining({ id: 'p1', usageCount: 1 })]);
    expect(await stored(USAGE_STORAGE_KEY)).toEqual([expect.objectContaining({ promptId: 'p1', platform: 'claude' })]);
  });

  it('a count storage refuses for lack of room: refused, the event of the use recorded all the same', async () => {
    const worker = await startServiceWorker();
    const write = vi.mocked(chrome.storage.local.set).getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
    vi.mocked(chrome.storage.local.set).mockImplementation((async (items: Record<string, unknown>) => {
      if ('prompts' in items) {
        throw new Error('Resource::kQuotaBytes quota exceeded');
      }
      await write(items);
    }) as never);

    expect(await insert(worker, 'p1')).toEqual({ success: false, error: expect.any(String) });
    await settle();

    expect(await stored('prompts')).toEqual([prompt('p1')]);
    expect(await stored(USAGE_STORAGE_KEY)).toEqual([expect.objectContaining({ promptId: 'p1', platform: 'claude' })]);
  });

  it('reported while Clear All Data holds the Prompts and waits for the settings: no event left after the clear', async () => {
    const worker = await startServiceWorker();
    const popup = context();
    // Another window is writing a setting, so the clear, which has the Prompts, waits for the settings lock
    const { reached, resume } = pauseWrite('settings');
    const saved = context().updateSettings({ sortOrder: 'title' });
    await reached;
    const cleared = popup.clearAllData();
    await settle();
    const used = insert(worker, 'p1');
    await settle();
    resume();

    expect(await settledWithin(3000, Promise.all([used, cleared, saved]))).toEqual([
      { success: false, error: expect.any(String) }, undefined, expect.objectContaining({ sortOrder: 'title' })
    ]);
    await settle();

    expect(await stored('prompts')).toBeUndefined();
    expect(await stored(USAGE_STORAGE_KEY)).toBeUndefined();
  });

  it('being counted as Clear All Data is asked for: counted and recorded before the clear, nothing left after it', async () => {
    const worker = await startServiceWorker();
    const { reached, resume } = pauseWrite('prompts');
    const used = insert(worker, 'p1');
    await reached;
    const cleared = context().clearAllData();
    await settle();
    resume();

    expect(await settledWithin(3000, Promise.all([used, cleared]))).toEqual([{ success: true }, undefined]);
    await settle();

    expect(await stored('prompts')).toBeUndefined();
    expect(await stored(USAGE_STORAGE_KEY)).toBeUndefined();
  });
});

/**
 * Two Prompts stored under one id, storage too full for a read to give the later one an id of its own: the Prompt
 * selector's read holds both under it, and the Insertion of the second, reported by its id alone, counted on the
 * first (My-Prompt-Manager-idcm). The message carries what that read said of the id (`asRead`): the use counts on
 * the Prompt of its rank, or nowhere when the read is out of date or `asRead` cannot be read. A message without it,
 * from a content script of an earlier Release still running in an open tab, counts on the first, as before.
 */
describe('background: an Insertion of one of two Prompts under one id (My-Prompt-Manager-idcm)', () => {
  const SHARED = 'shared';
  const weekly = { ...prompt(SHARED), title: 'Weekly report', createdAt: 1_700_000_000_000, usageCount: 2, lastUsedAt: 1_700_000_200_000 };
  const standup = { ...prompt(SHARED), title: 'Standup notes', createdAt: 1_700_000_010_000, usageCount: 2, lastUsedAt: 1_700_000_200_000 };
  /** What the selector's read, both under the shared id, says of each */
  const first = { bearers: 2, rank: 0, createdAt: weekly.createdAt };
  const second = { bearers: 2, rank: 1, createdAt: standup.createdAt };

  /** The Insertion of `promptId`, with what the selector's read said of it, `asRead`, when the message carries it */
  const insertAsRead = (worker: MessageListener, promptId: string, asRead: unknown): Promise<unknown> =>
    new Promise((resolve) => {
      worker(
        { type: 'PROMPT_USAGE_INCREMENT', data: { promptId, platform: 'claude', categoryId: DEFAULT_CATEGORY, asRead } },
        { tab: CLAUDE_TAB },
        resolve
      );
    });

  /** A write to the test storage as it is, refused or not */
  type Write = (items: Record<string, unknown>) => Promise<void>;

  /**
   * Storage that refuses Standup notes' new id, as a full one refuses the bytes it adds, and takes every other write,
   * the use counted and its event among them. Returns the write that refuses nothing, for the test's own seeding
   */
  const refuseStandupsNewId = (): Write => {
    const set = vi.mocked(chrome.storage.local.set);
    const write = set.getMockImplementation() as unknown as Write;
    set.mockImplementation((async (items: Record<string, unknown>) => {
      const prompts: unknown = items.prompts;
      if (Array.isArray(prompts) && prompts.some((entry: unknown) =>
        typeof entry === 'object' && entry !== null && Reflect.get(entry, 'createdAt') === standup.createdAt && Reflect.get(entry, 'id') !== SHARED)) {
        throw new Error('QUOTA_BYTES quota exceeded');
      }
      await write(items);
    }) as never);
    return write;
  };

  const storedPrompts = async (): Promise<Record<string, unknown>[]> =>
    (await chrome.storage.local.get('prompts')).prompts as Record<string, unknown>[];

  const usageEvents = async (): Promise<UsageEvent[]> =>
    ((await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY] as UsageEvent[] | undefined) ?? [];

  let uninstall: () => void;
  let writeAsIs: Write = async () => undefined;

  beforeEach(async () => {
    uninstall = installNavigatorLocks(new FakeLockManager());
    await chrome.storage.local.set({
      prompts: [weekly, standup],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
    writeAsIs = refuseStandupsNewId();
  });

  afterEach(() => {
    uninstall();
  });

  it('the second: counted on Standup notes alone, Weekly report as stored, and no event under the id, which names Weekly report once storage has room', async () => {
    const worker = await startServiceWorker();

    expect(await insertAsRead(worker, SHARED, second)).toEqual({ success: true });

    const [weeklyAfter, standupAfter] = await storedPrompts();
    expect(weeklyAfter).toEqual(weekly);
    expect(standupAfter).toMatchObject({ id: SHARED, title: 'Standup notes', usageCount: 3 });
    expect(await usageEvents()).toEqual([]);
  });

  it('the first: counted on Weekly report, its event recorded under the id, Standup notes as stored', async () => {
    const worker = await startServiceWorker();

    expect(await insertAsRead(worker, SHARED, first)).toEqual({ success: true });

    const [weeklyAfter, standupAfter] = await storedPrompts();
    expect(weeklyAfter).toMatchObject({ title: 'Weekly report', usageCount: 3 });
    expect(standupAfter).toEqual(standup);
    expect(await usageEvents()).toEqual([expect.objectContaining({ promptId: SHARED, platform: 'claude' })]);
  });

  it('the selector\'s read out of date, Standup notes under an id of its own since: counted nowhere, nothing recorded', async () => {
    const own = { ...standup, id: 'standup-own' };
    await writeAsIs({ prompts: [weekly, own] });
    const worker = await startServiceWorker();

    for (const asRead of [first, second]) {
      expect(await insertAsRead(worker, SHARED, asRead)).toEqual({ success: false, error: expect.any(String) });
    }

    expect(await storedPrompts()).toEqual([weekly, own]);
    expect(await usageEvents()).toEqual([]);
  });

  it('a message of an earlier Release, with no asRead: counted on the first and recorded, as before', async () => {
    const worker = await startServiceWorker();

    expect(await insert(worker, SHARED)).toEqual({ success: true });

    const [weeklyAfter, standupAfter] = await storedPrompts();
    expect(weeklyAfter).toMatchObject({ title: 'Weekly report', usageCount: 3 });
    expect(standupAfter).toEqual(standup);
    expect(await usageEvents()).toHaveLength(1);
  });

  it.each([
    ['of a card that was not in the read, no rank', { bearers: 2, rank: -1, createdAt: standup.createdAt }],
    ['of a rank past the Prompts under the id', { bearers: 2, rank: 5, createdAt: standup.createdAt }],
    ['in a shape not known', 'rank 1'],
    ['null', null]
  ])('an asRead that cannot be read, %s: counted nowhere, nothing recorded, and logged', async (_case, asRead) => {
    const worker = await startServiceWorker();
    const logger = await import('../../utils/logger');

    expect(await insertAsRead(worker, SHARED, asRead)).toEqual({ success: false, error: expect.any(String) });

    expect(await storedPrompts()).toEqual([weekly, standup]);
    expect(await usageEvents()).toEqual([]);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(expect.stringContaining('Use not counted'), expect.objectContaining({ promptId: SHARED }));
  });
});
