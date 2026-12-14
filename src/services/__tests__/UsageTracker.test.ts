import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { type PlatformType, USAGE_RETENTION_DAYS, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';
import * as Logger from '../../utils/logger';
import { UsageTracker } from '../UsageTracker';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}));

const FIXED_TIME = new Date('2025-01-15T12:00:00Z');
const FIXED_TIMESTAMP = FIXED_TIME.getTime();

/**
 * Helper to build a UsageEvent with defaults
 */
function buildUsageEvent(overrides: Partial<UsageEvent> = {}): UsageEvent {
  return {
    promptId: overrides.promptId ?? 'prompt-1',
    timestamp: overrides.timestamp ?? FIXED_TIMESTAMP,
    platform: overrides.platform ?? 'claude',
    categoryId: overrides.categoryId ?? null
  };
}

describe('UsageTracker', () => {
  let usageTracker: UsageTracker;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_TIME);
    usageTracker = UsageTracker.getInstance();

    // Clear storage before each test
    await chrome.storage.local.remove(USAGE_STORAGE_KEY);

    // Clear Logger mocks
    vi.mocked(Logger.info).mockClear();
    vi.mocked(Logger.warn).mockClear();
    vi.mocked(Logger.error).mockClear();
    vi.mocked(Logger.debug).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('getInstance', () => {
    it('should return the same instance (singleton)', () => {
      const instance1 = UsageTracker.getInstance();
      const instance2 = UsageTracker.getInstance();

      expect(instance1).toBe(instance2);
    });
  });

  describe('record', () => {
    it('should record a usage event', async () => {
      await usageTracker.record('prompt-1', 'claude', 'category-1');

      const result = await chrome.storage.local.get(USAGE_STORAGE_KEY);
      const history = result[USAGE_STORAGE_KEY] as UsageEvent[];

      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        promptId: 'prompt-1',
        platform: 'claude',
        categoryId: 'category-1'
      });
      expect(history[0].timestamp).toBe(FIXED_TIMESTAMP);
    });

    it('should record event with null categoryId', async () => {
      await usageTracker.record('prompt-1', 'chatgpt', null);

      const history = await usageTracker.getHistory();

      expect(history[0].categoryId).toBeNull();
    });

    it('should append to existing history', async () => {
      // Add initial event
      await usageTracker.record('prompt-1', 'claude', null);

      // Advance time and add another event
      vi.advanceTimersByTime(1000);
      await usageTracker.record('prompt-2', 'chatgpt', 'category-1');

      const history = await usageTracker.getHistory();

      expect(history).toHaveLength(2);
    });

    it('should record events for different platforms', async () => {
      const platforms: PlatformType[] = ['claude', 'chatgpt', 'gemini', 'perplexity', 'copilot', 'mistral', 'm365copilot', 'custom'];

      for (const platform of platforms) {
        await usageTracker.record('prompt-1', platform, null);
      }

      const history = await usageTracker.getHistory();

      expect(history).toHaveLength(platforms.length);
      expect(history.map(e => e.platform).sort()).toEqual(platforms.sort());
    });

    it('removes from storage the insertions older than the retention period, however few the history holds, and keeps the others', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const inside = buildUsageEvent({ promptId: 'inside', timestamp: FIXED_TIMESTAMP - retentionMs });
      const older = buildUsageEvent({ promptId: 'older', timestamp: FIXED_TIMESTAMP - retentionMs - 1 });
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: [older, inside] });

      await usageTracker.record('new-prompt', 'claude', null);

      const stored = (await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY] as UsageEvent[];
      expect(stored.map(e => e.promptId)).toEqual(['inside', 'new-prompt']);
    });
  });

  describe('getHistory', () => {
    it('should return empty array when no history exists', async () => {
      const history = await usageTracker.getHistory();

      expect(history).toEqual([]);
    });

    it('should return events sorted by timestamp (newest first)', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'old', timestamp: FIXED_TIMESTAMP - 2000 }),
        buildUsageEvent({ promptId: 'middle', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'new', timestamp: FIXED_TIMESTAMP })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistory();

      expect(history[0].promptId).toBe('new');
      expect(history[1].promptId).toBe('middle');
      expect(history[2].promptId).toBe('old');
    });

    it('should filter out events older than retention period', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'within-retention', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'at-boundary', timestamp: FIXED_TIMESTAMP - retentionMs }),
        buildUsageEvent({ promptId: 'expired', timestamp: FIXED_TIMESTAMP - retentionMs - 1 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistory();

      expect(history).toHaveLength(2);
      expect(history.map(e => e.promptId)).not.toContain('expired');
      expect(history.map(e => e.promptId)).toContain('within-retention');
      expect(history.map(e => e.promptId)).toContain('at-boundary');
    });
  });

  describe('clearHistory', () => {
    it('should remove all usage history', async () => {
      // Add some events
      await usageTracker.record('prompt-1', 'claude', null);
      await usageTracker.record('prompt-2', 'chatgpt', null);

      // Clear history
      await usageTracker.clearHistory();

      // Verify storage is set to empty array
      const result = await chrome.storage.local.get(USAGE_STORAGE_KEY);
      expect(result[USAGE_STORAGE_KEY]).toEqual([]);

      // Verify getHistory returns empty
      const history = await usageTracker.getHistory();
      expect(history).toEqual([]);
    });
  });

  describe('cleanup', () => {
    it('should remove expired events from storage', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'fresh', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ promptId: 'expired-1', timestamp: FIXED_TIMESTAMP - retentionMs - 1000 }),
        buildUsageEvent({ promptId: 'expired-2', timestamp: FIXED_TIMESTAMP - retentionMs - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      await usageTracker.cleanup();

      const result = await chrome.storage.local.get(USAGE_STORAGE_KEY);
      const history = result[USAGE_STORAGE_KEY] as UsageEvent[];

      expect(history).toHaveLength(1);
      expect(history[0].promptId).toBe('fresh');
    });

    it('should not write to storage if no events were removed', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'fresh-1', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ promptId: 'fresh-2', timestamp: FIXED_TIMESTAMP - 1000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      // Clear the mock call count
      vi.mocked(chrome.storage.local.set).mockClear();

      await usageTracker.cleanup();

      // Should not have called set since no events were removed
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('should handle empty history gracefully', async () => {
      await usageTracker.cleanup();

      const history = await usageTracker.getHistory();
      expect(history).toEqual([]);
    });

    it('resolves to the number of entries it removed', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      await chrome.storage.local.set({
        [USAGE_STORAGE_KEY]: [
          buildUsageEvent({ promptId: 'fresh', timestamp: FIXED_TIMESTAMP }),
          buildUsageEvent({ promptId: 'expired-1', timestamp: FIXED_TIMESTAMP - retentionMs - 1 }),
          buildUsageEvent({ promptId: 'expired-2', timestamp: FIXED_TIMESTAMP - retentionMs - 2 })
        ]
      });

      await expect(usageTracker.cleanup()).resolves.toBe(2);
      await expect(usageTracker.cleanup()).resolves.toBe(0);
    });
  });

  /**
   * Stored data comes from every earlier Release, and storage can hold what no Release wrote.
   * An entry that is not an insertion with a numeric time is outside the retention period: the
   * readers skip it and the writers remove it, and none of them throws it at the user.
   */
  describe('malformed stored entries', () => {
    const fresh = buildUsageEvent({ promptId: 'fresh', timestamp: FIXED_TIMESTAMP - 1000 });
    const malformed: unknown[] = [
      null,
      'not an insertion',
      42,
      { promptId: 'no-time', platform: 'claude', categoryId: null },
      { promptId: 'text-time', timestamp: String(FIXED_TIMESTAMP), platform: 'claude', categoryId: null },
      { promptId: 'nan-time', timestamp: Number.NaN, platform: 'claude', categoryId: null }
    ];

    const stored = async (): Promise<unknown> => (await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY];

    beforeEach(async () => {
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: [...malformed, fresh] });
    });

    it('getHistory skips them', async () => {
      await expect(usageTracker.getHistory()).resolves.toEqual([fresh]);
    });

    it('cleanup removes them', async () => {
      await expect(usageTracker.cleanup()).resolves.toBe(malformed.length);
      expect(await stored()).toEqual([fresh]);
    });

    it('record removes them and records the insertion', async () => {
      await usageTracker.record('new-prompt', 'claude', null);

      expect(await stored()).toEqual([fresh, buildUsageEvent({ promptId: 'new-prompt', timestamp: FIXED_TIMESTAMP })]);
    });

    it.each([
      ['an object', { 0: fresh }],
      ['a string', 'usage'],
      ['null', null]
    ])('reads a history stored as %s as empty, and the next insertion replaces it', async (_kind, value) => {
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: value });

      await expect(usageTracker.getHistory()).resolves.toEqual([]);
      await expect(usageTracker.cleanup()).resolves.toBe(0);
      await usageTracker.record('new-prompt', 'claude', null);

      expect(await stored()).toEqual([buildUsageEvent({ promptId: 'new-prompt', timestamp: FIXED_TIMESTAMP })]);
    });
  });

  describe('getHistoryForPrompt', () => {
    it('should return events for a specific prompt', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'prompt-1', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ promptId: 'prompt-2', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'prompt-1', timestamp: FIXED_TIMESTAMP - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistoryForPrompt('prompt-1');

      expect(history).toHaveLength(2);
      expect(history.every(e => e.promptId === 'prompt-1')).toBe(true);
    });

    it('should return empty array for non-existent prompt', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'prompt-1' })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistoryForPrompt('non-existent');

      expect(history).toEqual([]);
    });
  });

  describe('getHistoryForPlatform', () => {
    it('should return events for a specific platform', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ platform: 'claude', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ platform: 'chatgpt', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ platform: 'claude', timestamp: FIXED_TIMESTAMP - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistoryForPlatform('claude');

      expect(history).toHaveLength(2);
      expect(history.every(e => e.platform === 'claude')).toBe(true);
    });
  });

  describe('getTotalUsageCount', () => {
    it('should return total count of events', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ timestamp: FIXED_TIMESTAMP - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const count = await usageTracker.getTotalUsageCount();

      expect(count).toBe(3);
    });

    it('should return 0 for empty history', async () => {
      const count = await usageTracker.getTotalUsageCount();

      expect(count).toBe(0);
    });

    it('should exclude expired events from count', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const events: UsageEvent[] = [
        buildUsageEvent({ timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ timestamp: FIXED_TIMESTAMP - retentionMs - 1000 }) // expired
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const count = await usageTracker.getTotalUsageCount();

      expect(count).toBe(1);
    });
  });

  describe('Error Handling', () => {
    it('should handle storage quota exceeded error', async () => {
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(
        new Error('QUOTA_EXCEEDED: Storage quota exceeded')
      );

      await expect(usageTracker.record('prompt-1', 'claude', null))
        .rejects.toMatchObject({
          type: 'STORAGE_QUOTA_EXCEEDED',
          message: expect.stringContaining('Storage quota exceeded')
        });
    });

    // My-Prompt-Manager-khzm: what chrome.storage.local.set rejects with past QUOTA_BYTES, recorded from
    // an extension page (tests/e2e/storage/chrome-quota-refusal.spec.ts): Chrome 158 and Chromium 141,
    // then Chromium 133 and 136
    it.each([
      'Resource::kQuotaBytes quota exceeded',
      'QUOTA_BYTES quota exceeded'
    ])('reads Chrome\'s own refusal "%s" as storage quota exceeded', async (message) => {
      const refusal = new Error(message);
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(refusal);

      await expect(usageTracker.record('prompt-1', 'claude', null)).rejects.toMatchObject({
        type: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Storage quota exceeded. Usage history may need to be cleared.',
        details: refusal
      });
    });

    it('should handle storage API unavailable error', async () => {
      vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(
        new Error('storage API unavailable')
      );

      await expect(usageTracker.getHistory()).rejects.toMatchObject({
        type: 'STORAGE_UNAVAILABLE',
        message: expect.stringContaining('Storage API is unavailable')
      });
    });

    it('should handle unknown errors gracefully', async () => {
      vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(
        new Error('Some unknown error')
      );

      await expect(usageTracker.getHistory()).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: 'Some unknown error'
      });
    });
  });

  describe('Concurrent Operations', () => {
    it('should handle concurrent record operations', async () => {
      const recordPromises = Array.from({ length: 5 }, (_, i) =>
        usageTracker.record(`prompt-${i}`, 'claude', null)
      );

      await Promise.all(recordPromises);

      const history = await usageTracker.getHistory();

      expect(history).toHaveLength(5);
    });

    it('should handle concurrent clearHistory and record operations', async () => {
      // Pre-populate storage with some events
      const initialEvents: UsageEvent[] = [
        buildUsageEvent({ promptId: 'initial-1', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'initial-2', timestamp: FIXED_TIMESTAMP - 2000 }),
        buildUsageEvent({ promptId: 'initial-3', timestamp: FIXED_TIMESTAMP - 3000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: initialEvents });

      // Launch clearHistory and multiple record calls concurrently
      const promises = [
        usageTracker.clearHistory(),
        usageTracker.record('new-prompt-1', 'claude', null),
        usageTracker.record('new-prompt-2', 'chatgpt', null),
        usageTracker.record('new-prompt-3', 'gemini', null)
      ];

      // All operations should complete without error
      await expect(Promise.all(promises)).resolves.not.toThrow();

      // Final state should be consistent - either:
      // - clearHistory ran last: history is empty
      // - some records ran after clearHistory: history has those new records
      // - clearHistory ran first then all records: history has 3 new records
      const history = await usageTracker.getHistory();

      // History length should be 0, 1, 2, or 3 depending on execution order
      // (clearHistory could run at any point in the serialized queue)
      expect(history.length).toBeGreaterThanOrEqual(0);
      expect(history.length).toBeLessThanOrEqual(3);

      // If there are events, they should only be the new ones (not initial)
      // because clearHistory sets to empty array
      const promptIds = history.map(e => e.promptId);
      expect(promptIds).not.toContain('initial-1');
      expect(promptIds).not.toContain('initial-2');
      expect(promptIds).not.toContain('initial-3');
    });

    it('should handle concurrent clearHistory and cleanup operations', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

      // Pre-populate storage with mix of expired and fresh events
      const mixedEvents: UsageEvent[] = [
        buildUsageEvent({ promptId: 'fresh-1', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ promptId: 'fresh-2', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'expired-1', timestamp: FIXED_TIMESTAMP - retentionMs - 1000 }),
        buildUsageEvent({ promptId: 'expired-2', timestamp: FIXED_TIMESTAMP - retentionMs - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: mixedEvents });

      // Launch clearHistory and cleanup concurrently
      const promises = [
        usageTracker.clearHistory(),
        usageTracker.cleanup()
      ];

      // All operations should complete without error
      await expect(Promise.all(promises)).resolves.not.toThrow();

      // Final state should be consistent:
      // - If clearHistory runs last: history is empty
      // - If cleanup runs last after clearHistory: history is still empty (nothing to clean)
      // - If cleanup runs first: only fresh events remain, then clearHistory empties it
      // - If clearHistory runs first: empty, then cleanup does nothing (no events)
      const history = await usageTracker.getHistory();

      // Either empty (clearHistory won) or contains only fresh events
      // Since mutex serializes, clearHistory will likely run and set to empty,
      // and cleanup either runs before (leaving fresh events that get cleared)
      // or after (nothing to clean from empty array)
      expect(history.length).toBeGreaterThanOrEqual(0);
      expect(history.length).toBeLessThanOrEqual(2); // At most the 2 fresh events

      // If there are any events, they must be fresh (not expired)
      const promptIds = history.map(e => e.promptId);
      expect(promptIds).not.toContain('expired-1');
      expect(promptIds).not.toContain('expired-2');
    });

    it('should handle multiple concurrent clearHistory calls', async () => {
      // Pre-populate storage with events
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'event-1', timestamp: FIXED_TIMESTAMP }),
        buildUsageEvent({ promptId: 'event-2', timestamp: FIXED_TIMESTAMP - 1000 }),
        buildUsageEvent({ promptId: 'event-3', timestamp: FIXED_TIMESTAMP - 2000 }),
        buildUsageEvent({ promptId: 'event-4', timestamp: FIXED_TIMESTAMP - 3000 }),
        buildUsageEvent({ promptId: 'event-5', timestamp: FIXED_TIMESTAMP - 4000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      // Launch multiple clearHistory calls concurrently
      const promises = [
        usageTracker.clearHistory(),
        usageTracker.clearHistory(),
        usageTracker.clearHistory(),
        usageTracker.clearHistory(),
        usageTracker.clearHistory()
      ];

      // All operations should complete without error
      await expect(Promise.all(promises)).resolves.not.toThrow();

      // Final state should be empty - all clearHistory calls set to empty array
      const history = await usageTracker.getHistory();
      expect(history).toEqual([]);
    });
  });

  /**
   * The service worker removes the older insertions at startup while a popup, side panel or the
   * full-page Analytics view can clear the history: each runs UsageTracker in its own JS context over
   * the one chrome.storage. A context here is a UsageTracker instance of its own, over the shared
   * storage fake and a shared fake lock manager.
   */
  describe('across contexts', () => {
    let uninstall: () => void;

    /** A UsageTracker of its own context: the shared storage and the shared locks */
    const context = (): UsageTracker => Reflect.construct(UsageTracker, []);

    /** Makes the next read of the usage history slow; resolves when that read has started */
    const slowRead = (): Promise<void> => {
      const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as (
        keys: unknown
      ) => Promise<Record<string, unknown>>;
      return new Promise((started) => {
        vi.mocked(chrome.storage.local.get).mockImplementationOnce((async (keys: unknown) => {
          const result = await read(keys);
          started();
          await new Promise((resolve) => setTimeout(resolve, 20));
          return result;
        }) as never);
      });
    };

    let locks: FakeLockManager;

    beforeEach(() => {
      vi.useRealTimers();
      locks = new FakeLockManager();
      uninstall = installNavigatorLocks(locks);
    });

    afterEach(() => {
      uninstall();
    });

    it('the removal of the older insertions in the service worker cannot bring back a history that Clear history emptied meanwhile', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const now = Date.now();
      await chrome.storage.local.set({
        [USAGE_STORAGE_KEY]: [
          buildUsageEvent({ promptId: 'fresh', timestamp: now - 1000 }),
          buildUsageEvent({ promptId: 'expired', timestamp: now - retentionMs - 1000 })
        ]
      });
      const worker = context();
      const analytics = context();
      const readStarted = slowRead();

      const removal = worker.cleanup();
      await readStarted;
      await analytics.clearHistory();
      await removal;

      expect((await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY]).toEqual([]);
    });

    // Two instances in one test share the module's lock in memory: what excludes another context is
    // the Web Lock it asks for, under the name Clear All Data asks for too
    it('asks the other contexts for the usage history lock, the one Clear All Data takes, on every write', async () => {
      const tracker = context();

      await tracker.record('prompt-1', 'claude', null);
      await tracker.cleanup();
      await tracker.clearHistory();

      expect(locks.log.filter((entry) => entry.startsWith('acquire'))).toEqual([
        'acquire UsageTracker:usageHistory',
        'acquire UsageTracker:usageHistory',
        'acquire UsageTracker:usageHistory'
      ]);
    });
  });

  describe('Retention Period', () => {
    it('should use 30 days as retention period', () => {
      expect(USAGE_RETENTION_DAYS).toBe(30);
    });

    it('should correctly calculate retention cutoff', async () => {
      const thirtyDaysAgo = FIXED_TIMESTAMP - (30 * 24 * 60 * 60 * 1000);
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'exactly-30-days', timestamp: thirtyDaysAgo }),
        buildUsageEvent({ promptId: '29-days', timestamp: thirtyDaysAgo + 1000 }),
        buildUsageEvent({ promptId: '31-days', timestamp: thirtyDaysAgo - 1000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const history = await usageTracker.getHistory();

      expect(history.map(e => e.promptId)).toContain('exactly-30-days');
      expect(history.map(e => e.promptId)).toContain('29-days');
      expect(history.map(e => e.promptId)).not.toContain('31-days');
    });
  });

  describe('Quota Protection', () => {
    const MAX_EVENTS = 10000;

    it('keeps every insertion of the retention period below the hard limit, 9,000 of them and more', async () => {
      const events: UsageEvent[] = Array.from({ length: 9000 }, (_, i) =>
        buildUsageEvent({
          promptId: `prompt-${i}`,
          timestamp: FIXED_TIMESTAMP - i * 1000 // All within retention period
        })
      );
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      await usageTracker.record('new-prompt', 'claude', null);

      const history = await usageTracker.getHistory();
      expect(history.length).toBe(9001);
      expect(Logger.warn).not.toHaveBeenCalled();
    });

    it('should enforce hard limit by removing oldest events', async () => {
      // Pre-populate storage with MAX_EVENTS events all within retention period
      const events: UsageEvent[] = Array.from({ length: MAX_EVENTS }, (_, i) =>
        buildUsageEvent({
          promptId: `prompt-${i}`,
          // Space events 1 second apart, all within retention
          timestamp: FIXED_TIMESTAMP - i * 1000
        })
      );
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      // Record one more event to trigger hard limit
      await usageTracker.record('new-prompt', 'claude', null);

      // Verify hard limit warning was logged
      expect(Logger.warn).toHaveBeenCalledWith(
        'UsageTracker: Hard limit reached, removed oldest events',
        expect.objectContaining({
          component: 'UsageTracker',
          eventsRemoved: 1,
          maxEvents: MAX_EVENTS
        })
      );

      // Verify total events is now exactly MAX_EVENTS (oldest removed to make room for new)
      const history = await usageTracker.getHistory();
      expect(history.length).toBe(MAX_EVENTS);

      // Verify the oldest event was removed (prompt-9999 had the oldest timestamp)
      const promptIds = history.map(e => e.promptId);
      expect(promptIds).not.toContain('prompt-9999');

      // Verify the new event is present
      expect(promptIds).toContain('new-prompt');
    });

    it('removes the expired events before the hard limit counts, so none of the fresh ones goes', async () => {
      const retentionMs = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

      // MAX_EVENTS stored, half of them outside the 30 day retention period
      const freshEvents: UsageEvent[] = Array.from({ length: 5000 }, (_, i) =>
        buildUsageEvent({
          promptId: `fresh-${i}`,
          timestamp: FIXED_TIMESTAMP - i * 1000 // Within retention
        })
      );

      const expiredEvents: UsageEvent[] = Array.from({ length: 5000 }, (_, i) =>
        buildUsageEvent({
          promptId: `expired-${i}`,
          // Outside retention period (31+ days ago)
          timestamp: FIXED_TIMESTAMP - retentionMs - (i + 1) * 1000
        })
      );

      // Mix fresh and expired events
      const events = [...freshEvents, ...expiredEvents];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      await usageTracker.record('trigger-prompt', 'claude', null);

      // The hard limit was not reached once the expired events were gone
      expect(Logger.warn).not.toHaveBeenCalled();
      const stored = (await chrome.storage.local.get(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY] as UsageEvent[];
      expect(stored).toHaveLength(5001);

      // Verify only fresh events remain (plus the new trigger event)
      const history = await usageTracker.getHistory();
      expect(history.length).toBe(5001); // 5000 fresh + 1 new

      // Verify no expired events remain
      const expiredPromptIds = history.filter(e => e.promptId.startsWith('expired-'));
      expect(expiredPromptIds).toHaveLength(0);

      // Verify fresh events are still there
      const freshPromptIds = history.filter(e => e.promptId.startsWith('fresh-'));
      expect(freshPromptIds).toHaveLength(5000);

      // Verify the trigger event is present
      expect(history.map(e => e.promptId)).toContain('trigger-prompt');
    });
  });
});
