
import { describe, expect, it } from 'vitest';

import {
  checkQuotaAvailability,
  describeStorageUsage,
  formatBytes,
  isQuotaRefusal,
  QUOTA_THRESHOLDS,
  storedSize,
  storedSizeWithEntry
} from '../storageQuota';

describe('StorageQuota Utils', () => {
  // My-Prompt-Manager-khzm: what chrome.storage.local.set rejects with past QUOTA_BYTES, recorded from an
  // extension page of the built extension (tests/e2e/storage/chrome-quota-refusal.spec.ts)
  describe('isQuotaRefusal', () => {
    it.each([
      ['Chrome 141 and later (recorded on Google Chrome 158 and Chromium 141)', 'Resource::kQuotaBytes quota exceeded'],
      ['Chrome 136 and before (recorded on Chromium 133 and 136)', 'QUOTA_BYTES quota exceeded'],
      // Chrome builds each from "%s quota exceeded": this one is chrome.storage.sync's, never local's
      ['the quota of one item, in the same form', 'Resource::kQuotaBytesPerItem quota exceeded'],
      ['the text read before them', 'QUOTA_EXCEEDED'],
      ['the text read before them, with a reason', 'QUOTA_EXCEEDED: Storage quota exceeded']
    ])('reads the refusal of %s as a quota refusal', (_from, message) => {
      expect(isQuotaRefusal(new Error(message))).toBe(true);
      expect(isQuotaRefusal(message)).toBe(true);
    });

    it.each([
      'storage API unavailable',
      'IO error: 000003.log: Unable to create writable file (ChromeMethodBFE: 9::NewWritableFile::8)',
      'Prompt with id 1 not found',
      ''
    ])('does not read "%s" as a quota refusal', (message) => {
      expect(isQuotaRefusal(new Error(message))).toBe(false);
    });

    // Review round 1: Chrome's words inside a message that goes on, as a Category name the user typed
    it.each([
      'Category with name "quota exceeded" already exists',
      'Category with name "QUOTA_EXCEEDED" already exists',
      'Category "Api Quota Exceeded" is already in the Library',
      'Resource::kQuotaBytes quota exceeded, then something else'
    ])('does not read "%s", where Chrome\'s words do not end the message, as a quota refusal', (message) => {
      expect(isQuotaRefusal(new Error(message))).toBe(false);
    });

    it('does not read an error with no message as a quota refusal', () => {
      expect(isQuotaRefusal(undefined)).toBe(false);
      expect(isQuotaRefusal(null)).toBe(false);
      expect(isQuotaRefusal({})).toBe(false);
    });
  });

  describe('checkQuotaAvailability', () => {
    const totalQuota = 5 * 1024 * 1024; // 5MB

    it('should allow write when space is ample', () => {
      const currentUsage = 1 * 1024 * 1024; // 1MB
      const estimatedSize = 1000; // 1KB

      const result = checkQuotaAvailability(estimatedSize, currentUsage, totalQuota);

      expect(result.canWrite).toBe(true);
      expect(result.available).toBe(totalQuota - currentUsage);
      expect(result.afterWrite).toBe(currentUsage + estimatedSize);
      expect(result.percentageAfterWrite).toBeLessThan(QUOTA_THRESHOLDS.WARNING * 100);
    });

    it('should deny write when exceeding total quota', () => {
      const currentUsage = 4.99 * 1024 * 1024;
      const estimatedSize = 0.02 * 1024 * 1024; // 20KB

      const result = checkQuotaAvailability(estimatedSize, currentUsage, totalQuota);

      expect(result.canWrite).toBe(false);
      expect(result.reason).toMatch(/Insufficient storage space/);
    });

    // The storage warning shows this reason under the sizes of describeStorageUsage: one format for both
    it('gives the sizes in its reason as the storage warning shows them', () => {
      const result = checkQuotaAvailability(1536, totalQuota - 512, totalQuota);

      expect(result.reason).toBe(
        `Insufficient storage space. Need ${describeStorageUsage(1536, totalQuota).used} but only ${describeStorageUsage(512, totalQuota).used} available.`
      );
      expect(result.reason).toBe('Insufficient storage space. Need 1.5 KB but only 512 Bytes available.');
    });

    it('should deny write when exceeding danger threshold', () => {
      // DANGER threshold is 0.98
      const currentUsage = 0.97 * totalQuota;
      // Add enough to push over 0.98 but stay under 1.0
      const estimatedSize = 0.015 * totalQuota;

      const result = checkQuotaAvailability(estimatedSize, currentUsage, totalQuota);

      expect(result.canWrite).toBe(false);
      expect(result.reason).toMatch(/exceed safety threshold/);
      expect(result.percentageAfterWrite).toBeGreaterThan(QUOTA_THRESHOLDS.DANGER * 100);
    });
  });

  describe('storedSize', () => {
    it('counts one byte per ASCII character of the JSON Chrome stores', () => {
      expect(storedSize('x'.repeat(1000))).toBe(1002);
      expect(storedSize({ title: 'Draft', usageCount: 3 })).toBe('{"title":"Draft","usageCount":3}'.length);
    });

    it('counts the UTF-8 bytes of non-ASCII text, as Chrome measured them', () => {
      expect(storedSize('é'.repeat(1000))).toBe(2002);
      expect(storedSize('😀'.repeat(500))).toBe(2002);
      expect(storedSize('中'.repeat(1000))).toBe(3002);
    });

    it('counts the 6-byte escapes Chrome writes for <, U+2028 and U+2029, and the 2 bytes of \\n and "', () => {
      expect(storedSize('<'.repeat(1000))).toBe(6002);
      expect(storedSize('\u2028\u2029'.repeat(500))).toBe(6002);
      expect(storedSize('\n"'.repeat(500))).toBe(2002);
      expect(storedSize('>&'.repeat(500))).toBe(1002);
    });

    // Chrome writes a number that is not a 32-bit integer as a double: from 10^12 on in exponent form,
    // with no more digits than it needs, and a whole one below with ".0" after it. Each form here is what
    // Chromium 158 counted from an extension page (tests/e2e/storage/quota-estimates.spec.ts,
    // My-Prompt-Manager-7cnp): a timestamp that ends in zeros is shorter, so storedSize counts each one
    // to the byte, not at its longest form, and the difference of two counts is exact too
    it.each<[number, string]>([
      [0, '0'],
      [-0, '0'],
      [2_147_483_647, '2147483647'],
      [-2_147_483_648, '-2147483648'],
      [2_147_483_648, '2147483648.0'],
      [-2_147_483_649, '-2147483649.0'],
      [999_999_999_999, '999999999999.0'],
      [1_000_000_000_000, '1e+12'],
      [1_793_212_345_678, '1.793212345678e+12'],
      [1_793_212_345_670, '1.79321234567e+12'],
      [1_793_212_345_000, '1.793212345e+12'],
      [1_735_689_600_000, '1.7356896e+12'],
      [1_700_000_000_000, '1.7e+12'],
      [-1_793_212_345_678, '-1.793212345678e+12'],
      [1_793_212_345_678.5, '1.7932123456785e+12'],
      [9_007_199_254_740_991, '9.007199254740991e+15'],
      [1e21, '1e+21'],
      [1.5, '1.5'],
      [3_000_000_000.5, '3000000000.5'],
      [1e-7, '1e-7']
    ])('counts %d as Chrome writes it, %s', (value, chrome) => {
      expect(storedSize(value)).toBe(chrome.length);
      expect(storedSize({ createdAt: value })).toBe(`{"createdAt":${chrome}}`.length);
    });
  });

  // A restore keeps the Library's size as it adds and replaces Prompts (My-Prompt-Manager-2vxm): the
  // cap refuses exactly what measuring the whole Library refused only if the sum is exact to the byte
  describe('storedSizeWithEntry', () => {
    // Entries as a Library holds them, each counted its own way: escapes, multi-byte text, integers
    // past 32 bits (stored as doubles), values JSON leaves out or writes as null
    const entries: readonly Record<string, unknown>[] = [
      { id: 'ascii', title: 'Plain', content: 'x'.repeat(19_000), createdAt: 1_793_212_345_678, usageCount: 0 },
      { id: 'chinese', title: '中文', content: '中'.repeat(19_000), createdAt: 1_735_689_600_000 },
      { id: 'escaped', content: '<b>\u{2028}\u{2029}\n"\\', lastUsedAt: -1_793_212_345_678 },
      { id: 'emoji', content: '\u{1F469}\u{200D}\u{1F4BB} é', pinned: true, ratio: 1.5 },
      { id: 'sparse', content: 'Left out', pinned: undefined, missing: Number.NaN, nested: { createdAt: 4_294_967_296 } },
      {}
    ];

    it('is storedSize of the list with the entry added at its end, to the byte, from an empty list on', () => {
      let list: Record<string, unknown>[] = [];
      let size = storedSize(list);
      for (const entry of [...entries, ...entries]) {
        size = storedSizeWithEntry(size, list.length, storedSize(entry));
        list = [...list, entry];
        expect(size).toBe(storedSize(list));
      }
    });

    it('gives, less the old entry and plus the new one, storedSize of the list with an entry replaced', () => {
      const list = [...entries];
      for (const [index, replaced] of list.entries()) {
        for (const entry of entries) {
          const withReplacement = list.map((stored, at) => (at === index ? entry : stored));
          expect(storedSize(list) - storedSize(replaced) + storedSize(entry)).toBe(storedSize(withReplacement));
        }
      }
    });
  });

  describe('formatBytes', () => {
    it('formats zero and a few bytes in Bytes', () => {
      expect(formatBytes(0)).toBe('0 Bytes');
      expect(formatBytes(500)).toBe('500 Bytes');
    });

    it('formats KB, MB and GB with at most two decimals and no trailing zeros', () => {
      expect(formatBytes(1024)).toBe('1 KB');
      expect(formatBytes(1536)).toBe('1.5 KB');
      expect(formatBytes(19_200)).toBe('18.75 KB');
      expect(formatBytes(1024 * 1024)).toBe('1 MB');
      expect(formatBytes(1024 * 1024 * 1024)).toBe('1 GB');
    });
  });

  // The Settings bar and the storage warning show Chrome's use through this one function, so they agree
  describe('describeStorageUsage', () => {
    const QUOTA = 10_485_760;

    it('gives the bytes in use and the quota as sizes, and the percentage of the quota in use', () => {
      expect(describeStorageUsage(4_404_019, QUOTA)).toEqual({ percentage: 42, used: '4.2 MB', total: '10 MB' });
    });

    it('rounds the percentage to a whole number', () => {
      expect(describeStorageUsage(QUOTA * 0.9748332977294922, QUOTA).percentage).toBe(97);
      expect(describeStorageUsage(QUOTA * 0.004, QUOTA).percentage).toBe(0);
      expect(describeStorageUsage(QUOTA * 0.996, QUOTA).percentage).toBe(100);
    });

    it('formats bytes, kilobytes and gigabytes', () => {
      expect(describeStorageUsage(0, QUOTA).used).toBe('0 Bytes');
      expect(describeStorageUsage(500, QUOTA).used).toBe('500 Bytes');
      expect(describeStorageUsage(1536, QUOTA).used).toBe('1.5 KB');
      expect(describeStorageUsage(1_073_741_824, 2_147_483_648)).toEqual({ percentage: 50, used: '1 GB', total: '2 GB' });
    });
  });
});
