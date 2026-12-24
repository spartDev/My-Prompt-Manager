import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageTracker } from '../../services/UsageTracker';
import { buildPrompt } from '../../test/builders';
import { triggerChromeStorageChange } from '../../test/mocks';
import type { Prompt, UsageEvent } from '../../types';
import { DEFAULT_CATEGORY, USAGE_RETENTION_DAYS, USAGE_STORAGE_KEY } from '../../types';
import { useUsageStats } from '../useUsageStats';

const NOW = Date.now();

/**
 * Helper to build a UsageEvent with defaults
 */
function buildUsageEvent(overrides: Partial<UsageEvent> = {}): UsageEvent {
  return {
    promptId: overrides.promptId ?? 'prompt-1',
    timestamp: overrides.timestamp ?? NOW,
    platform: overrides.platform ?? 'claude',
    categoryId: overrides.categoryId ?? null
  };
}

describe('useUsageStats', () => {
  const mockPrompts: Prompt[] = [
    buildPrompt({ id: 'prompt-1', title: 'Test Prompt 1', category: 'Development' }),
    buildPrompt({ id: 'prompt-2', title: 'Test Prompt 2', category: 'Design' }),
    buildPrompt({ id: 'prompt-3', title: 'Test Prompt 3', category: DEFAULT_CATEGORY })
  ];

  beforeEach(async () => {
    // Initialize storage with default data
    await chrome.storage.local.set({
      prompts: mockPrompts,
      categories: [
        { id: 'cat-1', name: DEFAULT_CATEGORY },
        { id: 'cat-2', name: 'Development' },
        { id: 'cat-3', name: 'Design' }
      ],
      settings: {
        defaultCategory: DEFAULT_CATEGORY,
        sortOrder: 'updatedAt',
        sortDirection: 'desc',
        theme: 'light'
      }
    });

    // Clear usage history
    await chrome.storage.local.remove(USAGE_STORAGE_KEY);
  });

  describe('Loading', () => {
    it('should load usage stats on mount', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'prompt-1', platform: 'claude' }),
        buildUsageEvent({ promptId: 'prompt-2', platform: 'chatgpt', timestamp: NOW - 1000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      // Initially loading
      expect(result.current.loading).toBe(true);

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats).not.toBeNull();
      expect(result.current.stats?.totalUses).toBe(2);
      expect(result.current.error).toBeNull();
    });

    it('should return null stats while loading initially', async () => {
      const { result } = renderHook(() => useUsageStats());

      expect(result.current.loading).toBe(true);
      expect(result.current.stats).toBeNull();
    });

    it('should handle load errors gracefully', async () => {
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Failed to load'));

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeTruthy();

      getSpy.mockRestore();
    });
  });

  describe('Total Uses', () => {
    it('should calculate total uses correctly', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ timestamp: NOW }),
        buildUsageEvent({ timestamp: NOW - 1000 }),
        buildUsageEvent({ timestamp: NOW - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats?.totalUses).toBe(3);
    });

    it('should return 0 for empty history', async () => {
      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats?.totalUses).toBe(0);
    });
  });

  describe('Daily Usage', () => {
    it('should calculate daily usage for 30 days', async () => {
      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats?.dailyUsage).toHaveLength(USAGE_RETENTION_DAYS);
    });

    it('should count events per day correctly', async () => {
      // Noon: just after midnight, 2 seconds ago is the day before (My-Prompt-Manager-yrws)
      const noon = new Date(NOW).setHours(12, 0, 0, 0);
      const today = new Date(noon).toLocaleDateString('en-CA'); // YYYY-MM-DD, local day
      const events: UsageEvent[] = [
        buildUsageEvent({ timestamp: noon }),
        buildUsageEvent({ timestamp: noon - 1000 }),
        buildUsageEvent({ timestamp: noon - 2000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const todayUsage = result.current.stats?.dailyUsage.find(d => d.date === today);
      expect(todayUsage?.count).toBe(3);
    });

    it('should be sorted by date ascending', async () => {
      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const dates = result.current.stats?.dailyUsage.map(d => d.date) ?? [];
      const sortedDates = [...dates].sort();
      expect(dates).toEqual(sortedDates);
    });

    describe('in the local time zone (Europe/Paris)', () => {
      const systemTimeZone = process.env.TZ;

      beforeEach(() => {
        process.env.TZ = 'Europe/Paris';
        vi.useFakeTimers({ toFake: ['Date'] });
      });

      afterEach(() => {
        vi.useRealTimers();
        if (systemTimeZone === undefined) {
          delete process.env.TZ;
        } else {
          process.env.TZ = systemTimeZone;
        }
      });

      const dailyUsageAt = async (now: string, insertions: string[]) => {
        vi.setSystemTime(new Date(now));
        await chrome.storage.local.set({
          [USAGE_STORAGE_KEY]: insertions.map(at => buildUsageEvent({ timestamp: Date.parse(at) }))
        });

        const { result } = renderHook(() => useUsageStats());
        await waitFor(() => {
          expect(result.current.loading).toBe(false);
        });
        return result.current.stats;
      };

      it('counts an insertion at 00:30 on its own day, which ends the period', async () => {
        // 00:30 and 00:45 in Paris are still the day before in UTC
        const stats = await dailyUsageAt('2026-11-02T00:45:00+01:00', ['2026-11-02T00:30:00+01:00']);

        expect(stats?.dailyUsage[USAGE_RETENTION_DAYS - 1]).toEqual({ date: '2026-11-02', count: 1 });
        expect(stats?.dailyUsage.find(d => d.date === '2026-11-01')?.count).toBe(0);
      });

      it('keeps one entry per local day across the change back from summer time', async () => {
        // Paris leaves summer time (UTC+2) for UTC+1 at 03:00 on 25 October 2026
        const stats = await dailyUsageAt('2026-10-26T09:00:00+01:00', [
          '2026-10-25T00:30:00+02:00',
          '2026-10-25T23:30:00+01:00'
        ]);

        const dates = stats?.dailyUsage.map(d => d.date) ?? [];
        expect(dates).toHaveLength(USAGE_RETENTION_DAYS);
        expect(new Set(dates).size).toBe(USAGE_RETENTION_DAYS);
        expect([dates[0], dates[USAGE_RETENTION_DAYS - 1]]).toEqual(['2026-09-27', '2026-10-26']);
        expect(stats?.dailyUsage.find(d => d.date === '2026-10-25')?.count).toBe(2);
        expect(stats?.dailyUsage.find(d => d.date === '2026-10-24')?.count).toBe(0);
      });

      // My-Prompt-Manager-tysr: the period was counted once, as the view opened
      describe('in a view left open as the local day changes', () => {
        const LAST = USAGE_RETENTION_DAYS - 1;

        /** The view opened at `now`, its history read; it counts its renders. Its timers run only as the test advances them */
        const openAt = async (now: string, insertions: string[]) => {
          vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
          vi.setSystemTime(new Date(now));
          await chrome.storage.local.set({
            [USAGE_STORAGE_KEY]: insertions.map(at => buildUsageEvent({ timestamp: Date.parse(at) }))
          });
          let renders = 0;
          const { result } = renderHook(() => {
            renders++;
            return useUsageStats();
          });
          await act(async () => { await vi.advanceTimersByTimeAsync(0); });
          expect(result.current.loading).toBe(false);
          return { result, renders: () => renders };
        };

        /** The laptop sleeps until `now`: its timers do not run meanwhile, and the view shows again as it wakes */
        const wakeAt = (now: string) => {
          vi.setSystemTime(new Date(now));
          act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        };

        it('ends on the new day within a minute of midnight, the day before one from the end', async () => {
          const { result } = await openAt('2026-12-23T23:59:30+01:00', ['2026-12-23T12:00:00+01:00']);
          expect(result.current.stats?.dailyUsage[LAST]).toEqual({ date: '2026-12-23', count: 1 });

          act(() => { vi.advanceTimersByTime(60_000); });

          const days = result.current.stats?.dailyUsage ?? [];
          expect(days).toHaveLength(USAGE_RETENTION_DAYS);
          expect(days.slice(-2)).toEqual([{ date: '2026-12-23', count: 1 }, { date: '2026-12-24', count: 0 }]);
          expect(result.current.stats?.totalUses).toBe(1);
        });

        it('counts nothing again, and does not render, while the day has not changed', async () => {
          const { result, renders } = await openAt('2026-12-23T09:00:00+01:00', ['2026-12-23T08:00:00+01:00']);
          const { stats, history } = result.current;
          const rendersBefore = renders();

          act(() => { vi.advanceTimersByTime(14 * 60 * 60_000); });
          act(() => { document.dispatchEvent(new Event('visibilitychange')); });

          expect(result.current.stats).toBe(stats);
          expect(result.current.history).toBe(history);
          expect(renders()).toBe(rendersBefore);
        });

        it('lets go of the uses that left the 30 days, asleep at midnight and woken later, down to none', async () => {
          // At 14:00 on 24 December, the 30 days start at 14:00 on 24 November
          const { result } = await openAt('2026-12-23T23:59:30+01:00', ['2026-11-24T12:00:00+01:00', '2026-11-24T15:00:00+01:00']);
          expect(result.current.stats?.dailyUsage[0]).toEqual({ date: '2026-11-24', count: 2 });

          wakeAt('2026-12-24T14:00:00+01:00');

          expect(result.current.history.map(event => event.timestamp)).toEqual([Date.parse('2026-11-24T15:00:00+01:00')]);
          expect(result.current.stats?.totalUses).toBe(1);
          expect(result.current.stats?.timeOfDayDistribution.find(time => time.bucket === 'Afternoon')?.count).toBe(1);
          expect(result.current.stats?.dailyUsage[0]).toEqual({ date: '2026-11-25', count: 0 });

          wakeAt('2026-12-26T09:00:00+01:00');

          expect(result.current.history).toEqual([]);
          expect(result.current.stats?.totalUses).toBe(0);
          expect(result.current.stats?.dailyUsage[LAST].date).toBe('2026-12-26');
        });

        it('counts an Insertion made just after midnight on its day at once, before the next look at the day', async () => {
          const { result } = await openAt('2026-12-23T23:59:30+01:00', ['2026-12-23T12:00:00+01:00']);

          act(() => { vi.advanceTimersByTime(45_000); });
          const stored = [buildUsageEvent({ timestamp: Date.now() }), ...result.current.history];
          await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: stored });
          await act(async () => {
            triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: stored } });
            await vi.advanceTimersByTimeAsync(0);
          });

          expect(result.current.stats?.totalUses).toBe(2);
          expect(result.current.stats?.dailyUsage.slice(-2)).toEqual([{ date: '2026-12-23', count: 1 }, { date: '2026-12-24', count: 1 }]);
        });

        it('counts each use on its day of the new time zone once it changes, the date being the same in both', async () => {
          // 00:30 in Paris on 23 December is 18:30 on the 22nd in New York, where 10:00 in Paris is 04:00 on the 23rd
          const { result } = await openAt('2026-12-23T10:00:00+01:00', ['2026-12-23T00:30:00+01:00']);
          expect(result.current.stats?.dailyUsage[LAST]).toEqual({ date: '2026-12-23', count: 1 });
          expect(result.current.stats?.timeOfDayDistribution.find(time => time.bucket === 'Night')?.count).toBe(1);

          process.env.TZ = 'America/New_York';
          act(() => { vi.advanceTimersByTime(60_000); });

          expect(result.current.stats?.dailyUsage.slice(-2)).toEqual([{ date: '2026-12-22', count: 1 }, { date: '2026-12-23', count: 0 }]);
          expect(result.current.stats?.timeOfDayDistribution.find(time => time.bucket === 'Evening')?.count).toBe(1);
        });
      });
    });
  });

  describe('Time of Day Distribution', () => {
    it('should include all 4 time buckets', async () => {
      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const buckets = result.current.stats?.timeOfDayDistribution.map(t => t.bucket);
      expect(buckets).toEqual(['Morning', 'Afternoon', 'Evening', 'Night']);
    });

    it('should categorize times correctly', async () => {
      // Create events at different times of day using today's date
      const today = new Date();
      const makeTodayAt = (hour: number) => {
        const d = new Date(today);
        d.setHours(hour, 0, 0, 0);
        return d.getTime();
      };

      const morning = makeTodayAt(8); // 8 AM
      const afternoon = makeTodayAt(14); // 2 PM
      const evening = makeTodayAt(19); // 7 PM
      const night = makeTodayAt(23); // 11 PM

      const events: UsageEvent[] = [
        buildUsageEvent({ timestamp: morning }),
        buildUsageEvent({ timestamp: afternoon }),
        buildUsageEvent({ timestamp: evening }),
        buildUsageEvent({ timestamp: night })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const distribution = result.current.stats?.timeOfDayDistribution ?? [];
      expect(distribution.find(t => t.bucket === 'Morning')?.count).toBe(1);
      expect(distribution.find(t => t.bucket === 'Afternoon')?.count).toBe(1);
      expect(distribution.find(t => t.bucket === 'Evening')?.count).toBe(1);
      expect(distribution.find(t => t.bucket === 'Night')?.count).toBe(1);
    });
  });

  describe('Clear History', () => {
    it('should clear usage history', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'prompt-1' }),
        buildUsageEvent({ promptId: 'prompt-2', timestamp: NOW - 1000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats?.totalUses).toBe(2);

      await act(async () => {
        await result.current.clearHistory();
      });

      expect(result.current.history).toEqual([]);
      expect(result.current.stats?.totalUses).toBe(0);
    });

    it('should handle clear errors', async () => {
      const events: UsageEvent[] = [buildUsageEvent()];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Mock set to fail since clearHistory now uses setHistory([]) instead of remove()
      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Failed to clear'));

      await act(async () => {
        await expect(result.current.clearHistory()).rejects.toThrow();
      });

      expect(result.current.error).toBeTruthy();

      setSpy.mockRestore();
    });
  });

  describe('Refresh', () => {
    it('should refresh stats when called', async () => {
      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.stats?.totalUses).toBe(0);

      // Add event directly to storage
      const events: UsageEvent[] = [buildUsageEvent()];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      await act(async () => {
        await result.current.refresh();
      });

      expect(result.current.stats?.totalUses).toBe(1);
    });
  });

  describe('History Access', () => {
    it('should expose raw history events', async () => {
      const events: UsageEvent[] = [
        buildUsageEvent({ promptId: 'prompt-1' }),
        buildUsageEvent({ promptId: 'prompt-2', timestamp: NOW - 1000 })
      ];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: events });

      const { result } = renderHook(() => useUsageStats());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.history).toHaveLength(2);
    });
  });

  describe('while the view stays open', () => {
    it('reads the history again when an Insertion is stored, without going back to loading', async () => {
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.loading).toBe(false); });
      expect(result.current.history).toHaveLength(0);

      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });

      await waitFor(() => { expect(result.current.history).toHaveLength(1); });
      expect(result.current.loading).toBe(false);
      expect(result.current.stats?.totalUses).toBe(1);
    });

    it('does not put back the history a clear removed, when an older reload ends after it', async () => {
      const old = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: old });
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.history).toHaveLength(1); });

      // A reload reads the old history, and is held until after the clear
      const releases: Array<(history: UsageEvent[]) => void> = [];
      const release = (history: UsageEvent[]) => { releases.forEach(resolve => { resolve(history); }); };
      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockImplementationOnce(() => new Promise<UsageEvent[]>(resolve => { releases.push(resolve); }));
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: old } }); });

      await act(async () => { await result.current.clearHistory(); });
      await waitFor(() => { expect(result.current.history).toHaveLength(0); });
      await act(async () => { release(old); await Promise.resolve(); });

      expect(result.current.history).toHaveLength(0);
      getHistory.mockRestore();
    });

    it('still gives the Categories when a stored Insertion overtakes the first read', async () => {
      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      // The first read is held, so the reload below is sure to start, and end, before it
      const releases: Array<(events: UsageEvent[]) => void> = [];
      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockImplementationOnce(() => new Promise<UsageEvent[]>(resolve => { releases.push(resolve); }));
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(releases).toHaveLength(1); });

      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });
      await waitFor(() => { expect(result.current.history).toHaveLength(1); });
      expect(result.current.categories).toHaveLength(3);
      expect(result.current.prompts).toHaveLength(3);

      // The reload ended the loading state of the read it overtook
      expect(result.current.loading).toBe(false);

      // The first read ends last: superseded, it commits nothing
      await act(async () => { releases[0]([]); await Promise.resolve(); });
      expect(result.current.loading).toBe(false);
      expect(result.current.history).toHaveLength(1);
      expect(result.current.categories).toHaveLength(3);
      getHistory.mockRestore();
    });

    it('keeps loading until the reload that overtook the first read ends', async () => {
      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      // Both reads are held: the first one is released first, the reload after it
      const releases: Array<(events: UsageEvent[]) => void> = [];
      const held = () => new Promise<UsageEvent[]>(resolve => { releases.push(resolve); });
      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockImplementationOnce(held)
        .mockImplementationOnce(held);
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(releases).toHaveLength(1); });
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });
      await waitFor(() => { expect(releases).toHaveLength(2); });

      // The overtaken read ends: nothing is read yet, so the view is still loading, not empty
      await act(async () => { releases[0]([]); await Promise.resolve(); });
      expect(result.current.loading).toBe(true);
      expect(result.current.stats).toBeNull();

      await act(async () => { releases[1](history); await Promise.resolve(); });
      await waitFor(() => { expect(result.current.loading).toBe(false); });
      expect(result.current.history).toHaveLength(1);
      expect(result.current.error).toBeNull();
      getHistory.mockRestore();
    });

    it('shows the failure of a reload that overtook the first read, since nothing was read', async () => {
      const releases: Array<(events: UsageEvent[]) => void> = [];
      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockImplementationOnce(() => new Promise<UsageEvent[]>(resolve => { releases.push(resolve); }))
        .mockRejectedValueOnce(new Error('Storage unavailable'));
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(releases).toHaveLength(1); });

      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: [] } }); });
      await waitFor(() => { expect(result.current.loading).toBe(false); });
      expect(result.current.error).toBeTruthy();

      await act(async () => { releases[0]([]); await Promise.resolve(); });
      expect(result.current.error).toBeTruthy();
      getHistory.mockRestore();
    });

    it('keeps what is shown when a reload fails after a read succeeded', async () => {
      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.history).toHaveLength(1); });

      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockRejectedValueOnce(new Error('Storage unavailable'));
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });
      await waitFor(() => { expect(getHistory).toHaveBeenCalledTimes(1); });
      await act(async () => { await Promise.resolve(); });

      expect(result.current.error).toBeNull();
      expect(result.current.history).toHaveLength(1);
      expect(result.current.loading).toBe(false);
      getHistory.mockRestore();
    });

    it('reads the Prompts again when the use count is stored after the history', async () => {
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.loading).toBe(false); });

      // The history change comes first and reads the Prompt before its use is counted
      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });
      await waitFor(() => { expect(result.current.history).toHaveLength(1); });

      const counted = mockPrompts.map(prompt => (prompt.id === 'prompt-1' ? { ...prompt, usageCount: 1 } : prompt));
      await chrome.storage.local.set({ prompts: counted });
      act(() => { triggerChromeStorageChange({ prompts: { newValue: counted } }); });

      await waitFor(() => {
        expect(result.current.prompts.find(prompt => prompt.id === 'prompt-1')?.usageCount).toBe(1);
      });
      expect(result.current.loading).toBe(false);
    });

    it('follows the changes once chrome.storage is there, when it was missing at first', async () => {
      const storage = chrome.storage;
      Reflect.deleteProperty(chrome, 'storage');
      let rendered: ReturnType<typeof renderHook<ReturnType<typeof useUsageStats>, unknown>>;
      try {
        rendered = renderHook(() => useUsageStats());
      } finally {
        Object.assign(chrome, { storage });
      }
      const { result } = rendered;
      // The reads waited for the storage too
      await waitFor(() => { expect(result.current.loading).toBe(false); }, { timeout: 2000 });
      expect(result.current.history).toHaveLength(0);

      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });

      await waitFor(() => { expect(result.current.history).toHaveLength(1); });
    });

    it('clears the error of a failed first read once a reload gives the data', async () => {
      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory')
        .mockRejectedValueOnce(new Error('Failed to load'));
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.error).toBeTruthy(); });

      const history = [buildUsageEvent({ promptId: 'prompt-1' })];
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: history });
      act(() => { triggerChromeStorageChange({ [USAGE_STORAGE_KEY]: { newValue: history } }); });

      await waitFor(() => { expect(result.current.history).toHaveLength(1); });
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
      getHistory.mockRestore();
    });

    it('ignores what is stored under another key', async () => {
      const { result } = renderHook(() => useUsageStats());
      await waitFor(() => { expect(result.current.loading).toBe(false); });

      const getHistory = vi.spyOn(UsageTracker.getInstance(), 'getHistory');
      act(() => { triggerChromeStorageChange({ settings: { newValue: {} } }); });

      expect(getHistory).not.toHaveBeenCalled();
      getHistory.mockRestore();
    });
  });
});
