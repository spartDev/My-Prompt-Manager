import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { getChromeMock } from '../../test/mocks';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { pauseRead, settle, settledWithin } from '../../test/utils/storageGates';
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
 * The service worker counts an Insertion on its Prompt (the Prompt lock) beside its usage event
 * (the usage history lock), never one inside the other: Clear All Data takes the Prompt lock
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
