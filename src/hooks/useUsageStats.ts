import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { StorageManager } from '../services/storage';
import { UsageTracker } from '../services/UsageTracker';
import { type AppError, type Category, type Prompt, USAGE_RETENTION_DAYS, USAGE_STORAGE_KEY, type UsageEvent } from '../types';
import type {
  DailyUsage,
  TimeOfDayDistribution,
  UsageStats,
  UseUsageStatsReturn
} from '../types/hooks';
import { Logger, toError } from '../utils';
import { ensureStorageAvailable } from '../utils/chromeStorage';
import { useNowByDay } from './useNowByDay';

const RETENTION_MS = USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const TIME_BUCKETS = ['Night', 'Morning', 'Afternoon', 'Evening'] as const;

/**
 * Get time bucket based on hour of day
 * Morning: 6-12, Afternoon: 12-18, Evening: 18-22, Night: 22-6
 */
function getTimeBucket(hour: number): string {
  if (hour >= 6 && hour < 12) {
    return 'Morning';
  }
  if (hour >= 12 && hour < 18) {
    return 'Afternoon';
  }
  if (hour >= 18 && hour < 22) {
    return 'Evening';
  }
  return 'Night';
}

/**
 * Format date as YYYY-MM-DD, its local calendar day (like Day of Week and Time of Day)
 */
function formatDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

/**
 * Calculate daily usage for the 30 local days that end with the day of `now`
 */
function calculateDailyUsage(events: UsageEvent[], now: number): DailyUsage[] {
  const dailyMap = new Map<string, number>();

  // Initialize all 30 days with 0 counts
  for (let i = USAGE_RETENTION_DAYS - 1; i >= 0; i--) {
    const date = new Date(now);
    date.setDate(date.getDate() - i);
    dailyMap.set(formatDate(date), 0);
  }

  // Count events per day
  for (const event of events) {
    const dateStr = formatDate(new Date(event.timestamp));
    if (dailyMap.has(dateStr)) {
      dailyMap.set(dateStr, (dailyMap.get(dateStr) ?? 0) + 1);
    }
  }

  // Convert to sorted array
  return Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));
}

/**
 * Calculate time of day distribution
 */
function calculateTimeOfDayDistribution(events: UsageEvent[]): TimeOfDayDistribution[] {
  const bucketCounts = new Map<string, number>();

  // Initialize all buckets with 0
  for (const bucket of TIME_BUCKETS) {
    bucketCounts.set(bucket, 0);
  }

  for (const event of events) {
    const hour = new Date(event.timestamp).getHours();
    const bucket = getTimeBucket(hour);
    bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
  }

  // Return in logical order: Morning, Afternoon, Evening, Night
  return ['Morning', 'Afternoon', 'Evening', 'Night'].map(bucket => ({
    bucket,
    count: bucketCounts.get(bucket) ?? 0
  }));
}

/**
 * Hook for fetching and aggregating usage analytics
 */
export function useUsageStats(): UseUsageStatsReturn {
  const [readHistory, setReadHistory] = useState<UsageEvent[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<AppError | null>(null);

  // Each read or clear takes the next generation; a read commits only if none started after it, so
  // an older read that ends last cannot put back what a newer one, or a clear, replaced
  const generationRef = useRef(0);
  // Whether a read has given the view its data yet: a reload that fails before that is an error to
  // show, one that fails after it leaves the data already shown
  const hasLoadedRef = useRef(false);

  const refresh = useCallback(async () => {
    const generation = ++generationRef.current;
    try {
      setLoading(true);
      setError(null);

      // Fetch history, prompts and categories in parallel
      const storageManager = StorageManager.getInstance();
      const [usageHistory, allPrompts, allCategories] = await Promise.all([
        UsageTracker.getInstance().getHistory(),
        storageManager.getPrompts(),
        storageManager.getCategories()
      ]);

      if (generation !== generationRef.current) { return; }
      setReadHistory(usageHistory);
      setPrompts(allPrompts);
      setCategories(allCategories);
      hasLoadedRef.current = true;
    } catch (err) {
      if (generation === generationRef.current) {
        setError(err as AppError);
      }
    } finally {
      // The loading state ends with the latest read: a read that was overtaken leaves it to the one
      // that overtook it, or the view would show as empty what is only not read yet
      if (generation === generationRef.current) {
        setLoading(false);
      }
    }
  }, []); // Singletons never change

  const clearHistory = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      await UsageTracker.getInstance().clearHistory();
      generationRef.current++;
      setReadHistory([]);
    } catch (err) {
      setError(err as AppError);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []); // Singleton never changes

  // A read leaves out the uses older than the 30 days as it runs. In a view left open, those that have aged
  // out since go as the local day changes, as a new read would leave them out. A new list each time, so
  // that what is counted from it, here and in the views, is counted again on the new day, or in the new
  // time zone, and not in between (My-Prompt-Manager-tysr)
  const now = useNowByDay();
  const history = useMemo(() => readHistory.filter(event => event.timestamp >= now - RETENTION_MS), [readHistory, now]);

  // Compute stats from history
  const stats = useMemo((): UsageStats | null => {
    if (loading && history.length === 0) {
      return null;
    }

    return {
      totalUses: history.length,
      dailyUsage: calculateDailyUsage(history, now),
      timeOfDayDistribution: calculateTimeOfDayDistribution(history)
    };
  }, [history, loading, now]);

  // Initial load
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // An Insertion counted while the view stays open (the side panel, beside a Platform) shows at once:
  // the history, the Prompts and the Categories are read again, without starting the loading state,
  // so nothing flickers. A reload that overtakes a read still loading ends that loading state itself
  useEffect(() => {
    let stale = false;
    const handleStorageChange = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
      // An Insertion writes the history and the Prompt's use count apart, in either order: reading
      // on the history alone could keep a Prompt just inserted among the Never used
      if (areaName !== 'local' || !(USAGE_STORAGE_KEY in changes || 'prompts' in changes)) { return; }
      const generation = ++generationRef.current;
      // Everything the first read gives: this reload may overtake it, and it then commits nothing
      const storageManager = StorageManager.getInstance();
      void Promise.all([UsageTracker.getInstance().getHistory(), storageManager.getPrompts(), storageManager.getCategories()])
        .then(([usageHistory, allPrompts, allCategories]) => {
          if (stale || generation !== generationRef.current) { return; }
          setReadHistory(usageHistory);
          setPrompts(allPrompts);
          setCategories(allCategories);
          hasLoadedRef.current = true;
          // The view has its data: an earlier read that failed is no longer the state to show
          setError(null);
          // Ends the loading state of a read this reload overtook; a no-op otherwise
          setLoading(false);
        })
        .catch((err: unknown) => {
          Logger.error('Failed to reload usage history', toError(err), { component: 'useUsageStats' });
          if (stale || generation !== generationRef.current) { return; }
          // The read this reload overtook gave nothing: without data to keep, the failure is shown
          if (!hasLoadedRef.current) {
            setError(err as AppError);
          }
          setLoading(false);
        });
    };
    // chrome.storage, or its onChanged, may be missing when analytics.html opens before the extension
    // is ready (see useTheme): the listener is then added once the storage is there, as the reads wait
    let subscribed: typeof chrome.storage.onChanged | undefined;
    const subscribe = (): boolean => {
      const storageApi = typeof chrome !== 'undefined' ? chrome.storage : undefined;
      const onChangedApi = storageApi ? storageApi.onChanged : undefined;
      if (stale || !onChangedApi) { return false; }
      onChangedApi.addListener(handleStorageChange);
      subscribed = onChangedApi;
      return true;
    };
    if (!subscribe()) {
      void ensureStorageAvailable().then(subscribe).catch((err: unknown) => {
        Logger.error('Usage history changes are not followed', toError(err), { component: 'useUsageStats' });
      });
    }
    return () => {
      stale = true;
      subscribed?.removeListener(handleStorageChange);
    };
  }, []);

  return {
    stats,
    history,
    prompts,
    categories,
    loading,
    error,
    refresh,
    clearHistory
  };
}
