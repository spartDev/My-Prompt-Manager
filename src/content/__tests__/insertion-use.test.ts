/**
 * The Prompt chosen in the Prompt selector is the one inserted, and its use counts on it alone, from the row to
 * the stored count: the content script, its selector and the service worker are the real ones, over the fake
 * chrome.storage. The message between them is copied as JSON, as Chrome sends it.
 *
 * Two Prompts can be stored under one id, storage too full for a read to give the later one its own
 * (My-Prompt-Manager-3dh7). The selector found the chosen Prompt by its id: choosing the later one inserted the
 * first one's text, and its use counted on the first (My-Prompt-Manager-nbve).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { getChromeMock } from '../../test/mocks';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { DEFAULT_CATEGORY, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';
import { PromptLibraryInjector } from '../core/injector';
import { SELECTOR_HOST_ID } from '../selector/controller';

vi.mock('../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn()
}));

type MessageListener = (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void) => boolean | undefined;
type Stored = Record<string, unknown>;
type Write = (items: Stored) => Promise<void>;

const SHARED = 'restored-\uFFFD';
const stored = (id: string, title: string, content: string, createdAt: number): Stored => ({
  id, title, content, category: DEFAULT_CATEGORY, createdAt, updatedAt: createdAt, usageCount: 2, lastUsedAt: 1_700_000_200_000
});
const weekly = stored(SHARED, 'Weekly report', '  Summarize my week\nin five lines.\n', 1_700_000_000_000);
const standup = stored(SHARED, 'Standup notes', 'List what I did <yesterday>:\n\n  - one line each  ', 1_700_000_010_000);
const review = stored('review', 'Code review', 'Review this diff.', 1_700_000_020_000);

const storedPrompts = async (): Promise<Stored[]> => (await chrome.storage.local.get('prompts')).prompts as Stored[];
const usesByTitle = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries((await storedPrompts()).map(({ title, usageCount }) => [title, usageCount]));
const events = async (): Promise<UsageEvent[]> =>
  ((await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY] as UsageEvent[] | undefined) ?? [];

/** Storage that refuses Standup notes' new id, as a full one does, and takes every other write. Returns the write that refuses nothing */
const refuseStandupsNewId = (): Write => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation() as unknown as Write;
  set.mockImplementation((async (items: Stored) => {
    const prompts = items.prompts as Stored[] | undefined;
    if (prompts?.some(({ createdAt, id }) => createdAt === standup.createdAt && id !== SHARED)) {
      throw new Error('QUOTA_BYTES quota exceeded');
    }
    await write(items);
  }) as never);
  return write;
};

/** The service worker, loaded afresh: its runtime.onMessage listener */
const startServiceWorker = async (): Promise<MessageListener> => {
  vi.resetModules();
  const addListener = vi.mocked(getChromeMock().runtime.onMessage.addListener);
  addListener.mockClear();
  await import('../../background/background');
  return addListener.mock.calls.at(-1)?.[0] as unknown as MessageListener;
};

describe('A Prompt chosen in the Prompt selector: its text is inserted and its use counted, on it alone', () => {
  let injector: PromptLibraryInjector;
  let field: HTMLTextAreaElement;
  let uninstallLocks: () => void;
  let writeAsIs: Write;
  /** The service worker's answers to the uses the content script reported */
  let answers: Promise<unknown>[];

  const root = (): ShadowRoot | null => document.getElementById(SELECTOR_HOST_ID)?.shadowRoot ?? null;
  const rows = (): HTMLElement[] => [...(root()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  const titleOf = (row: Element | undefined): string | null | undefined => row?.querySelector('.mpm-row-title')?.textContent;
  const row = (title: string): HTMLElement => rows().find((candidate) => titleOf(candidate) === title) as HTMLElement;
  const press = (key: string): void => {
    root()?.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));
  };

  const openSelector = async (): Promise<void> => {
    injector.showPromptSelector(field);
    await vi.waitFor(async () => { expect(rows()).toHaveLength((await storedPrompts()).length); });
  };

  const choose = async (title: string, by: 'keyboard' | 'pointer'): Promise<void> => {
    if (by === 'pointer') {
      row(title).click();
      return;
    }
    const at = rows().findIndex((candidate) => titleOf(candidate) === title);
    for (let i = 0; i < at; i++) {
      press('ArrowDown');
    }
    await vi.waitFor(() => { expect(row(title).getAttribute('aria-selected')).toBe('true'); });
    press('Enter');
  };

  /** The service worker's answer to the one use reported, which comes after the text has arrived in the field */
  const answered = async (): Promise<unknown> => {
    await vi.waitFor(() => { expect(answers).toHaveLength(1); });
    return answers[0];
  };

  beforeEach(async () => {
    Object.defineProperty(window, 'location', { value: { hostname: 'chatgpt.com', href: 'https://chatgpt.com/', pathname: '/' }, writable: true, configurable: true });
    document.execCommand = vi.fn().mockReturnValue(false);
    uninstallLocks = installNavigatorLocks(new FakeLockManager());
    await chrome.storage.local.set({
      prompts: [weekly, standup, review],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
    writeAsIs = refuseStandupsNewId();

    const worker = await startServiceWorker();
    answers = [];
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((message: { type?: string }) => {
      if (message.type !== 'PROMPT_USAGE_INCREMENT') {
        return Promise.resolve(undefined);
      }
      const answer = new Promise((resolve) => {
        worker(JSON.parse(JSON.stringify(message)), { tab: { id: 7, url: 'https://chatgpt.com/' } as chrome.tabs.Tab }, resolve);
      });
      answers.push(answer);
      return answer;
    }) as never);

    field = document.createElement('textarea');
    document.body.append(field);
    injector = new PromptLibraryInjector();
    await injector.initialize();
  });

  afterEach(() => {
    injector.cleanup();
    uninstallLocks();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  describe.each(['keyboard', 'pointer'] as const)('chosen by %s', (by) => {
    it('the second of two that share an id: its own text, Verbatim, and its own count, the first as stored; no event, which the id would give to the first', async () => {
      await openSelector();
      await choose('Standup notes', by);

      expect(await answered()).toEqual({ success: true });
      expect(field.value).toBe(standup.content);
      expect(await usesByTitle()).toEqual({ 'Weekly report': 2, 'Standup notes': 3, 'Code review': 2 });
      expect((await storedPrompts())[0]).toEqual(weekly);
      expect(await events()).toEqual([]);
    });

    it('the first of two that share an id: its own text and count, its event recorded, the second as stored', async () => {
      await openSelector();
      await choose('Weekly report', by);

      expect(await answered()).toEqual({ success: true });
      expect(field.value).toBe(weekly.content);
      expect(await usesByTitle()).toEqual({ 'Weekly report': 3, 'Standup notes': 2, 'Code review': 2 });
      expect((await storedPrompts())[1]).toEqual(standup);
      expect(await events()).toEqual([expect.objectContaining({ promptId: SHARED, platform: 'chatgpt' })]);
    });

    it('a Prompt whose id is its own: its text, its count and its event, as before', async () => {
      await openSelector();
      await choose('Code review', by);

      expect(await answered()).toEqual({ success: true });
      expect(field.value).toBe(review.content);
      expect(await usesByTitle()).toEqual({ 'Weekly report': 2, 'Standup notes': 2, 'Code review': 3 });
      expect(await events()).toEqual([expect.objectContaining({ promptId: 'review', platform: 'chatgpt' })]);
    });
  });

  it('a Prompt stored without the time it was created still counts its use', async () => {
    const { createdAt: _createdAt, ...undated } = review;
    await writeAsIs({ prompts: [undated] });
    await openSelector();
    await choose('Code review', 'keyboard');

    expect(await answered()).toEqual({ success: true });
    expect(await usesByTitle()).toEqual({ 'Code review': 3 });
  });

  // The selector lists what it read as it opened: the Prompt chosen is the row the user sees, whatever the Library did since
  describe('the Library changed under the open selector', () => {
    const asRead = { bearers: 2, rank: 1, createdAt: standup.createdAt as number };

    it('the second edited: the text of its row is inserted, its use counts on it, and its edit stays', async () => {
      await openSelector();
      await StorageManager.getInstance().updatePrompt(SHARED, { content: 'Edited since.' }, asRead);
      await choose('Standup notes', 'keyboard');

      expect(await answered()).toEqual({ success: true });
      expect(field.value).toBe(standup.content);
      expect(await usesByTitle()).toEqual({ 'Weekly report': 2, 'Standup notes': 3, 'Code review': 2 });
      expect((await storedPrompts())[1]).toMatchObject({ content: 'Edited since.' });
    });

    it('the second deleted: the text of its row is inserted, and its use counts on no other Prompt', async () => {
      await openSelector();
      await StorageManager.getInstance().deletePrompt(SHARED, asRead);
      await choose('Standup notes', 'keyboard');

      expect(await answered()).toEqual({ success: false, error: expect.any(String) });
      expect(field.value).toBe(standup.content);
      expect(await storedPrompts()).toEqual([weekly, review]);
      expect(await events()).toEqual([]);
    });

    it('the second given an id of its own: the text of its row is inserted, and its use counts on no other Prompt', async () => {
      const split = [weekly, { ...standup, id: 'standup-own' }, review];
      await openSelector();
      // Room again: a read gives Standup notes its own id
      vi.mocked(chrome.storage.local.set).mockImplementation(writeAsIs as never);
      await chrome.storage.local.set({ prompts: split });
      await choose('Standup notes', 'keyboard');

      expect(await answered()).toEqual({ success: false, error: expect.any(String) });
      expect(field.value).toBe(standup.content);
      expect(await storedPrompts()).toEqual(split);
      expect(await events()).toEqual([]);

      // Opened again, the selector lists the Library as it is now, each Prompt under its own id
      answers.length = 0;
      field.value = '';
      await vi.waitFor(() => { expect(rows()).toHaveLength(0); });
      await openSelector();
      await choose('Standup notes', 'keyboard');

      expect(await answered()).toEqual({ success: true });
      expect(field.value).toBe(standup.content);
      expect(await usesByTitle()).toEqual({ 'Weekly report': 2, 'Standup notes': 3, 'Code review': 2 });
    });
  });
});
