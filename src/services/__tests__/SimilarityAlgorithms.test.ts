import { describe, expect, it } from 'vitest';

import {
  calculateSimilarityOptimized, 
  levenshteinDistanceOptimized
} from '../SimilarityAlgorithms';

describe('SimilarityAlgorithms', () => {
  describe('levenshteinDistanceOptimized', () => {
    it('should calculate distance correctly for identical strings', () => {
      const distance = levenshteinDistanceOptimized('test', 'test');
      expect(distance).toBe(0);
    });

    it('should calculate distance for completely different strings', () => {
      const distance = levenshteinDistanceOptimized('abc', 'xyz');
      expect(distance).toBe(3);
    });

    it('should handle empty strings', () => {
      expect(levenshteinDistanceOptimized('', '')).toBe(0);
      expect(levenshteinDistanceOptimized('test', '')).toBe(4);
      expect(levenshteinDistanceOptimized('', 'test')).toBe(4);
    });

    it('should calculate single character insertion', () => {
      const distance = levenshteinDistanceOptimized('test', 'tests');
      expect(distance).toBe(1);
    });

    it('should calculate single character deletion', () => {
      const distance = levenshteinDistanceOptimized('tests', 'test');
      expect(distance).toBe(1);
    });

    it('should calculate single character substitution', () => {
      const distance = levenshteinDistanceOptimized('test', 'best');
      expect(distance).toBe(1);
    });

    it('should handle multiple operations', () => {
      const distance = levenshteinDistanceOptimized('kitten', 'sitting');
      expect(distance).toBe(3); // k→s, e→i, insert g
    });

    it('should terminate early when threshold exceeded', () => {
      const distance = levenshteinDistanceOptimized(
        'verylongstring',
        'completelydifferent',
        5
      );
      expect(distance).toBe(Infinity);
    });

    it('should exceed the threshold on two 20,000-character strings, the longest a Prompt can be', () => {
      // How soon it gives up is timed under Cost below
      const distance = levenshteinDistanceOptimized('a'.repeat(20000), 'b'.repeat(20000), 100);

      expect(distance).toBe(Infinity);
    });

    it('should use O(min(m,n)) space', () => {
      // This is a conceptual test - actual memory usage verification would require profiling
      // We verify it doesn't throw OOM errors with large strings
      const str1 = 'x'.repeat(10000);
      const str2 = 'y'.repeat(5000);

      expect(() => {
        levenshteinDistanceOptimized(str1, str2, 1000);
      }).not.toThrow();
    });

    it('should swap strings to optimize space usage', () => {
      // Shorter string should be used for row allocation
      const short = 'abc';
      const long = 'x'.repeat(1000);

      const distance1 = levenshteinDistanceOptimized(short, long);
      const distance2 = levenshteinDistanceOptimized(long, short);

      expect(distance1).toBe(distance2);
    });

    it('should handle unicode characters', () => {
      const distance = levenshteinDistanceOptimized('café', 'cafe');
      expect(distance).toBe(1);
    });
  });

  describe('calculateSimilarityOptimized', () => {
    it('should return 1.0 for identical strings', () => {
      const similarity = calculateSimilarityOptimized('test', 'test');
      expect(similarity).toBe(1.0);
    });

    it('should return 1.0 for empty strings', () => {
      const similarity = calculateSimilarityOptimized('', '');
      expect(similarity).toBe(1.0);
    });

    it('should return value between 0 and 1', () => {
      const similarity = calculateSimilarityOptimized('hello', 'hallo');
      expect(similarity).toBeGreaterThan(0);
      expect(similarity).toBeLessThan(1);
    });

    it('should return -1 for similarity below threshold', () => {
      const similarity = calculateSimilarityOptimized(
        'completely',
        'different',
        0.9 // High threshold
      );
      expect(similarity).toBe(-1);
    });

    it('should calculate reasonable similarity for similar strings', () => {
      const similarity = calculateSimilarityOptimized('hello', 'hallo');
      expect(similarity).toBeGreaterThan(0.7);
    });

    it('should be case-sensitive', () => {
      const sim1 = calculateSimilarityOptimized('Test', 'test');
      const sim2 = calculateSimilarityOptimized('test', 'test');
      // Case difference means sim1 should be less than sim2
      expect(sim1).toBeLessThan(sim2);
      expect(sim2).toBe(1.0);
    });
  });

  describe('Edge Cases', () => {
    it('should handle strings with only whitespace', () => {
      const similarity = calculateSimilarityOptimized('   ', '   ');
      expect(similarity).toBe(1.0);
    });

    it('should handle strings with special characters', () => {
      const similarity = calculateSimilarityOptimized('!!!@@@###', '!!!@@@###');
      expect(similarity).toBe(1.0);
    });

    it('should handle unicode and emoji', () => {
      const similarity = calculateSimilarityOptimized('Hello 🌍', 'Hello 🌍');
      expect(similarity).toBe(1.0);
    });

    it('should handle newlines and tabs', () => {
      const similarity = calculateSimilarityOptimized('line1\nline2\t tab', 'line1\nline2\t tab');
      expect(similarity).toBe(1.0);
    });

    it('should handle very different lengths', () => {
      const short = 'a';
      const long = 'x'.repeat(10000);

      expect(() => {
        calculateSimilarityOptimized(short, long);
      }).not.toThrow();
    });

    it('should handle empty strings', () => {
      expect(levenshteinDistanceOptimized('', '')).toBe(0);
      expect(calculateSimilarityOptimized('', '')).toBe(1.0);
    });
  });

  /**
   * A cost here is a ratio to a baseline timed in the same run, never a time in milliseconds: a busy
   * machine slows both sides alike (My-Prompt-Manager-lb0v). Each side is the fastest of 20 runs, the two
   * taken in turns. Under heavy load a measure is now and then off by up to 3 times (seen at loads over 250,
   * under coverage), where a slower algorithm is off at every measure: a ratio over its limit is measured
   * again, up to three times in all, and the lowest counts.
   */
  describe('Cost', () => {
    const expectCostRatioUnder = (limit: number, measured: () => unknown, baseline: () => unknown): void => {
      let lowest = Infinity;
      for (let attempt = 0; attempt < 3 && lowest >= limit; attempt++) {
        const fastest = [Infinity, Infinity];
        for (let round = 0; round < 20; round++) {
          [measured, baseline].forEach((run, side) => {
            const start = performance.now();
            run();
            fastest[side] = Math.min(fastest[side], performance.now() - start);
          });
        }
        lowest = Math.min(lowest, fastest[0] / fastest[1]);
      }
      expect(lowest).toBeLessThan(limit);
    };

    it('gives up as soon as no alignment can stay within the distance allowed, not at the end', () => {
      // Within 20 edits, every row's minimum passes 20 at row 21: 42,000 cells, as many as a full comparison
      // of two 205-character strings (42,025). Compared to the end, as a threshold checked only on the
      // result would, it is 4,000,000 cells, 95 times as many.
      const apart = ['a'.repeat(2000), 'b'.repeat(2000)] as const;
      const full = ['a'.repeat(205), 'b'.repeat(205)] as const;
      expect(levenshteinDistanceOptimized(...apart, 20)).toBe(Infinity);
      expect(levenshteinDistanceOptimized(...full)).toBe(205);

      // 0.96 to 1.03 at loads of 54 to 370 on 10 cores, under coverage too. Over 2 when the threshold is
      // checked every 64 rows (3.0), every 256 rows (12) or on the result only (91), or when the whole
      // matrix is allocated first (17); a check every 32 rows passes (1.5)
      expectCostRatioUnder(
        2,
        () => levenshteinDistanceOptimized(...apart, 20),
        () => levenshteinDistanceOptimized(...full)
      );
    });

    it('costs per cell what the textbook two-row comparison costs', () => {
      const textbook = (a: string, b: string): number => {
        let previous = Array.from({ length: a.length + 1 }, (_, i) => i);
        let current = new Array<number>(a.length + 1).fill(0);
        for (let j = 1; j <= b.length; j++) {
          current[0] = j;
          for (let i = 1; i <= a.length; i++) {
            current[i] = Math.min(previous[i] + 1, current[i - 1] + 1, previous[i - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          }
          [previous, current] = [current, previous];
        }
        return previous[a.length];
      };
      // 300 characters each, a full comparison of 90,000 cells
      const one = 'word '.repeat(60);
      const other = 'ward '.repeat(60);
      expect(levenshteinDistanceOptimized(one, other)).toBe(textbook(one, other));

      // 1.14 to 1.23 at loads of 54 to 370 on 10 cores, under coverage too; 10 with Intl.Collator comparing
      // each pair of characters. A smaller slowdown passes: 2.2 with toLowerCase on both characters
      expectCostRatioUnder(
        3,
        () => levenshteinDistanceOptimized(one, other),
        () => textbook(one, other)
      );
    });
  });

  describe('Threshold Behavior', () => {
    it('should respect threshold in calculateSimilarityOptimized', () => {
      const result = calculateSimilarityOptimized('abc', 'xyz', 0.99);
      expect(result).toBe(-1); // Should return -1 when below threshold
    });

    it('should return actual value when above threshold', () => {
      const result = calculateSimilarityOptimized('test', 'test', 0.9);
      expect(result).toBe(1.0);
    });

    it('should handle threshold of 0', () => {
      const result = calculateSimilarityOptimized('abc', 'xyz', 0);
      expect(result).toBeGreaterThanOrEqual(0);
    });

    it('should handle threshold of 1', () => {
      const result = calculateSimilarityOptimized('abc', 'xyz', 1.0);
      expect(result).toBe(-1); // Won't match unless identical
    });
  });

  describe('Algorithm Correctness', () => {
    it('should produce consistent results across repeated calls', () => {
      const str1 = 'test string';
      const str2 = 'test string';

      const result1 = calculateSimilarityOptimized(str1, str2);
      const result2 = calculateSimilarityOptimized(str1, str2);
      const result3 = calculateSimilarityOptimized(str1, str2);

      expect(result1).toBe(result2);
      expect(result2).toBe(result3);
    });

    it('should be symmetric (similarity(a,b) === similarity(b,a))', () => {
      const str1 = 'hello';
      const str2 = 'hallo';

      const sim1 = calculateSimilarityOptimized(str1, str2);
      const sim2 = calculateSimilarityOptimized(str2, str1);

      expect(sim1).toBe(sim2);
    });

    it('should satisfy similarity(a,a) === 1.0', () => {
      const testStrings = ['', 'a', 'test', 'x'.repeat(100), 'y'.repeat(1000)];

      testStrings.forEach(str => {
        expect(calculateSimilarityOptimized(str, str)).toBe(1.0);
      });
    });

    it('should satisfy 0 <= similarity(a,b) <= 1 (or -1 for below threshold)', () => {
      const pairs = [
        ['abc', 'xyz'],
        ['hello', 'hallo'],
        ['test', 'test'],
        ['', 'nonempty'],
        ['x'.repeat(1000), 'y'.repeat(1000)]
      ];

      pairs.forEach(([str1, str2]) => {
        const sim = calculateSimilarityOptimized(str1, str2);
        expect(sim).toBeGreaterThanOrEqual(-1); // -1 if below threshold
        expect(sim).toBeLessThanOrEqual(1);
      });
    });
  });
});
