/**
 * Storage quota utilities for proactive quota management
 * Chrome storage.local limit: 10 MB (10,485,760 bytes) since Chrome 114
 */

/**
 * Storage quota thresholds for different warning levels
 */
export const QUOTA_THRESHOLDS = {
  SAFE: 0.7,      // 70% - Below it the warning level is 'safe'; from it, 'warning'
  WARNING: 0.85,  // 85% - From it, 'critical'
  CRITICAL: 0.95, // 95% - From it, 'danger'
  DANGER: 0.98    // 98% - Block all writes
} as const;

export type StorageWarningLevel = 'safe' | 'warning' | 'critical' | 'danger';

/**
 * How full Chrome storage is, by QUOTA_THRESHOLDS: SAFE, WARNING and CRITICAL each start the next level
 *
 * @param used Bytes in use, as chrome.storage.local.getBytesInUse counts them
 * @param total The quota, chrome.storage.local.QUOTA_BYTES
 */
export function storageWarningLevel(used: number, total: number): StorageWarningLevel {
  const share = used / total;
  if (share < QUOTA_THRESHOLDS.SAFE) {return 'safe';}
  if (share < QUOTA_THRESHOLDS.WARNING) {return 'warning';}
  if (share < QUOTA_THRESHOLDS.CRITICAL) {return 'critical';}
  return 'danger';
}

/**
 * Check if there's enough quota available before writing data
 *
 * @param estimatedSize Estimated size of data to be written (in bytes)
 * @param currentUsage Current storage usage (in bytes)
 * @param totalQuota Total storage quota (in bytes)
 * @returns Object with canWrite flag and details
 */
export function checkQuotaAvailability(
  estimatedSize: number,
  currentUsage: number,
  totalQuota: number
): {
  canWrite: boolean;
  available: number;
  afterWrite: number;
  percentageAfterWrite: number;
  reason?: string;
} {
  const available = totalQuota - currentUsage;
  const afterWrite = currentUsage + estimatedSize;
  const percentageAfterWrite = (afterWrite / totalQuota) * 100;

  // Check if write would exceed quota
  if (estimatedSize > available) {
    return {
      canWrite: false,
      available,
      afterWrite,
      percentageAfterWrite,
      reason: `Insufficient storage space. Need ${formatBytes(estimatedSize)} but only ${formatBytes(available)} available.`
    };
  }

  // Check if write would push us into danger zone (98%+)
  if (afterWrite / totalQuota > QUOTA_THRESHOLDS.DANGER) {
    return {
      canWrite: false,
      available,
      afterWrite,
      percentageAfterWrite,
      reason: `Write would exceed safety threshold (98%). Storage would be ${percentageAfterWrite.toFixed(1)}% full.`
    };
  }

  return {
    canWrite: true,
    available,
    afterWrite,
    percentageAfterWrite
  };
}

// Chrome builds its refusal from "%s quota exceeded", the quota passed first: "Resource::kQuotaBytes quota
// exceeded" on Chrome 141 and later, "QUOTA_BYTES quota exceeded" on Chrome 136 and before. QUOTA_EXCEEDED
// is the text read before them. The words must end the message: inside it, they can be a name the user
// typed, as in "Category with name "quota exceeded" already exists"
const QUOTA_REFUSAL = /quota[ _]exceeded$/i;

/**
 * Whether `error` is chrome.storage.local refusing a write past its quota, QUOTA_BYTES. Recorded from an
 * extension page (tests/e2e/storage/chrome-quota-refusal.spec.ts, My-Prompt-Manager-khzm), Chrome rejects
 * it with "Resource::kQuotaBytes quota exceeded" on Google Chrome 158 and Chromium 141, and with
 * "QUOTA_BYTES quota exceeded" on Chromium 133 and 136. StorageManager and UsageTracker give it the type
 * STORAGE_QUOTA_EXCEEDED, for which App opens the storage warning. Only a message that ends with the
 * words is one: StorageManager's own refusals are typed before any text is read, and still, a message
 * that goes on past them is not Chrome's.
 */
export function isQuotaRefusal(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return QUOTA_REFUSAL.test(message);
}

const utf8 = new TextEncoder();

// Chrome writes these characters as 6-byte \uXXXX escapes in the JSON it stores
const ESCAPED_BY_CHROME = /[<\u2028\u2029]/g;
const escapeLikeChrome = (char: string) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;

// Chrome writes an integer past 32 bits, such as a timestamp, as a double: 1793212345678 becomes
// 1.793212345678e+12, at most 5 bytes longer than its JSON
const DOUBLE_EXTRA_BYTES = 5;
const isStoredAsDouble = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && (value > 2 ** 31 - 1 || value < -(2 ** 31));

/**
 * The bytes `value` takes in chrome.storage.local: the JSON Chrome stores, in UTF-8, as getBytesInUse
 * counts it. It never counts less than Chrome: an integer past 32 bits counts its longest form.
 */
export function storedSize(value: unknown): number {
  let doubles = 0;
  const json = JSON.stringify(value, (_key, item: unknown) => {
    if (isStoredAsDouble(item)) {
      doubles += 1;
    }
    return item;
  });
  return utf8.encode(json.replace(ESCAPED_BY_CHROME, escapeLikeChrome)).length + doubles * DOUBLE_EXTRA_BYTES;
}

/**
 * storedSize of a list with one entry added at its end, from the list's storedSize and length and the
 * entry's storedSize, without measuring the list again. A list is stored as its two brackets, its
 * entries and a comma between two entries, and storedSize counts an entry that is an object, as a
 * Prompt is, alone as it counts it in the list (its escapes and its integers past 32 bits included),
 * so this is `storedSize([...list, entry])` to the byte. Replacing an entry is the list's size less the old
 * entry's plus the new one's.
 *
 * @param listSize storedSize(list)
 * @param listLength list.length
 * @param entrySize storedSize(entry)
 */
export function storedSizeWithEntry(listSize: number, listLength: number, entrySize: number): number {
  return listSize + entrySize + (listLength > 0 ? 1 : 0);
}

/**
 * A size as every storage display shows it, the refusal reasons included: "0 Bytes", "1.5 KB", "10 MB"
 *
 * @param bytes Number of bytes
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) {return '0 Bytes';}
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), sizes.length - 1);
  return `${String(parseFloat((bytes / 1024 ** i).toFixed(2)))} ${sizes[i]}`;
}

/**
 * Chrome storage use as the Settings bar and the storage warning both show it, so they never disagree:
 * the share of the quota in use as a whole percentage, and the two sizes.
 *
 * @param used Bytes in use, as chrome.storage.local.getBytesInUse counts them
 * @param total The quota, chrome.storage.local.QUOTA_BYTES
 */
export function describeStorageUsage(used: number, total: number): { percentage: number; used: string; total: string } {
  return {
    percentage: total > 0 ? Math.min(Math.round((used / total) * 100), 100) : 0,
    used: formatBytes(used),
    total: formatBytes(total)
  };
}
