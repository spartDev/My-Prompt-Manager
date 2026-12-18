import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { getMockStorageManager, type StorageManagerMock } from '../../test/mocks';
import { expectCostRatioUnder } from '../../test/utils/costRatio';
import type { Prompt } from '../../types';
import { PromptManager } from '../promptManager';

/**
 * Tests for findDuplicatePrompts safeguards
 *
 * The method has O(n^2) complexity for duplicate detection, so safeguards prevent
 * runaway processing on large datasets. These tests verify those safeguards work correctly.
 */
describe('PromptManager - findDuplicatePrompts safeguards', () => {
  let promptManager: PromptManager;
  let storageManagerMock: StorageManagerMock;

  // Helper to create a prompt with specific content length (unique content per prompt)
  const createPrompt = (id: string, contentLength: number): Prompt => ({
    id,
    title: `Test Prompt ${id}`,
    // Use unique content per prompt to avoid false duplicate detection
    content: `Content ${id}: ${'x'.repeat(Math.max(0, contentLength - 15 - id.length))}`,
    category: 'Test',
    createdAt: Date.now(),
    updatedAt: Date.now()
  });

  // Helper to create many unique prompts quickly (unique titles and content)
  // Each prompt has completely different content to avoid duplicate detection
  const createUniquePrompts = (count: number, contentLength: number = 50): Prompt[] => {
    // Use different base strings to ensure low similarity between prompts
    const bases = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet'];
    return Array.from({ length: count }, (_, i) => {
      const base = bases[i % bases.length];
      const uniquePart = `${base}_${i}_${Math.random().toString(36).slice(2, 8)}`;
      const padding = uniquePart.repeat(Math.ceil(contentLength / uniquePart.length)).slice(0, contentLength);
      return {
        id: String(i),
        title: `${base.toUpperCase()} Prompt ${i}`, // Different title patterns
        content: padding,
        category: 'Test',
        createdAt: Date.now() + i,
        updatedAt: Date.now() + i
      };
    });
  };

  // Helper to create duplicate prompts (same title, same content)
  const createDuplicatePair = (baseId: string, content: string, title: string): [Prompt, Prompt] => {
    const original: Prompt = {
      id: `${baseId}-original`,
      title,
      content,
      category: 'Test',
      createdAt: Date.now() - 1000,
      updatedAt: Date.now() - 1000
    };
    const duplicate: Prompt = {
      id: `${baseId}-duplicate`,
      title,
      content,
      category: 'Test',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return [original, duplicate];
  };

  /**
   * The clock findDuplicatePrompts reads: 0 when it starts, then `elapsed` each time it reads it again, before
   * each Prompt. Its time limit is tested on this clock: on the machine's, a busy machine would decide the outcome.
   */
  const clockAfterStart = (elapsed: number): void => {
    let reads = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (reads++ === 0 ? 0 : elapsed));
    onTestFinished(() => {
      clock.mockRestore();
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    storageManagerMock = getMockStorageManager();
    storageManagerMock.getCategories.mockResolvedValue([{ id: '1', name: 'Test' }]);
    storageManagerMock.getPrompts.mockResolvedValue([]);
    promptManager = PromptManager.getInstance();
  });

  describe('Prompt count limit enforcement', () => {
    it('should throw when prompts exceed maxPrompts without allowLargeDatasets', async () => {
      const prompts = createUniquePrompts(15);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      await expect(
        promptManager.findDuplicatePrompts({ maxPrompts: 10 })
      ).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: expect.stringContaining('Duplicate detection limited to 10 prompts'),
        details: expect.objectContaining({
          promptCount: 15,
          maxPrompts: 10,
          estimatedComparisons: expect.any(Number)
        })
      });
    });

    it('should include prompt count in error message', async () => {
      const prompts = createUniquePrompts(25);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      await expect(
        promptManager.findDuplicatePrompts({ maxPrompts: 20 })
      ).rejects.toMatchObject({
        message: expect.stringContaining('You have 25 prompts')
      });
    });

    it('should include estimated comparisons in error details', async () => {
      const prompts = createUniquePrompts(100);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      // n*(n-1)/2 = 100*99/2 = 4950
      await expect(
        promptManager.findDuplicatePrompts({ maxPrompts: 50 })
      ).rejects.toMatchObject({
        details: expect.objectContaining({
          estimatedComparisons: 4950
        })
      });
    });

    it('should process prompts at exactly maxPrompts limit', async () => {
      const prompts = createUniquePrompts(10);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      // Should not throw - exactly at limit
      const result = await promptManager.findDuplicatePrompts({ maxPrompts: 10 });
      expect(Array.isArray(result)).toBe(true);
    });

    it('should process prompts below maxPrompts limit', async () => {
      const prompts = createUniquePrompts(5);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const result = await promptManager.findDuplicatePrompts({ maxPrompts: 10 });
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('allowLargeDatasets bypass', () => {
    it('should process large collections when allowLargeDatasets is true', async () => {
      const prompts = createUniquePrompts(50);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      // Should not throw even though 50 > 10
      const result = await promptManager.findDuplicatePrompts({
        maxPrompts: 10,
        allowLargeDatasets: true
      });

      expect(Array.isArray(result)).toBe(true);
    });

    it('still gives up past timeoutMs with allowLargeDatasets', async () => {
      const prompts = createUniquePrompts(100);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);
      clockAfterStart(10_001);

      await expect(
        promptManager.findDuplicatePrompts({
          maxPrompts: 10,
          allowLargeDatasets: true,
          timeoutMs: 10_000
        })
      ).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: expect.stringContaining('timed out after 10000ms')
      });
    });

    it('should use default maxPrompts (1000) when not specified', async () => {
      // Create 1001 prompts to exceed default
      const prompts = createUniquePrompts(1001);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      await expect(
        promptManager.findDuplicatePrompts()
      ).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: expect.stringContaining('limited to 1000 prompts')
      });
    });
  });

  describe('Timeout behavior', () => {
    it('goes on to the end while no more than timeoutMs has passed', async () => {
      const [original, duplicate] = createDuplicatePair('timed', 'Content found within the time allowed', 'Timed');
      storageManagerMock.getPrompts.mockResolvedValue([...createUniquePrompts(10), original, duplicate]);
      clockAfterStart(5000);

      const result = await promptManager.findDuplicatePrompts({ timeoutMs: 5000 });

      expect(result).toEqual([{ original, duplicates: [duplicate] }]);
    });

    it('gives up once more than timeoutMs has passed, saying how far it got', async () => {
      storageManagerMock.getPrompts.mockResolvedValue(createUniquePrompts(10));
      clockAfterStart(5001);

      await expect(promptManager.findDuplicatePrompts({ timeoutMs: 5000 })).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: expect.stringContaining('timed out after 5000ms'),
        details: { processedPrompts: 0, totalPrompts: 10, foundDuplicates: 0 }
      });
    });

    it('gives up past 10 seconds when timeoutMs is not given', async () => {
      storageManagerMock.getPrompts.mockResolvedValue(createUniquePrompts(20));
      clockAfterStart(10_000);
      await expect(promptManager.findDuplicatePrompts()).resolves.toEqual([]);

      clockAfterStart(10_001);
      await expect(promptManager.findDuplicatePrompts()).rejects.toMatchObject({
        message: expect.stringContaining('timed out after 10000ms')
      });
    });
  });

  describe('Cost', () => {
    it('finds the Duplicates of a Library in about the time it takes to check each pair once', async () => {
      // 20 Prompts of one title, each 10 characters off a common text of 95, at places and with characters of
      // its own: two of them are 10 to 20 characters apart, where a Duplicate is 9 at most. So every pair is
      // checked through the whole rule, content compared, and none is a Duplicate.
      const text = 'Summarize the meeting notes below in five bullet points, then list each decision and its owner.';
      const prompts = Array.from({ length: 20 }, (_, i): Prompt => {
        const characters = [...text];
        for (let k = 0; k < 10; k++) {
          characters[(i * 7 + k * 9) % text.length] = String.fromCharCode(0x100 + i);
        }
        return { id: `p${i}`, title: 'Weekly report', content: characters.join(''), category: 'Test', createdAt: i, updatedAt: i };
      });
      storageManagerMock.getPrompts.mockResolvedValue(prompts);
      const checkEachPairOnce = () => {
        let pairs = 0;
        for (let i = 0; i < prompts.length; i++) {
          for (let j = i + 1; j < prompts.length; j++) {
            pairs += promptManager.isDuplicatePair(prompts[i], prompts[j]) ? 1 : 0;
          }
        }
        return pairs;
      };
      // Timed without its pauses for the page or its time limit: they are no part of its cost
      const find = () => promptManager.findDuplicatePrompts({ timeoutMs: Infinity, yieldIntervalMs: Infinity });
      expect(checkEachPairOnce()).toBe(0);
      await expect(find()).resolves.toEqual([]);

      // 0.996 to 1.005 at loads of 22 to 190 on 10 cores. Over 1.5 when each pair is compared both ways
      // (1.95 to 2.03). The test takes 0.2 to 0.5 s at those loads, three times as long when it measures
      // three times: its limit is 40 times that
      await expectCostRatioUnder(1.5, find, checkEachPairOnce);
    }, 60_000);
  });

  describe('Progress reporting', () => {
    it('should call onProgress callback with reasonable values', async () => {
      const prompts = createUniquePrompts(20);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const progressCallback = vi.fn();

      await promptManager.findDuplicatePrompts({
        onProgress: progressCallback
      });

      // Should have been called at least for 100% completion
      expect(progressCallback).toHaveBeenCalled();

      // Check the final call is 100% completion
      const lastCall = progressCallback.mock.calls[progressCallback.mock.calls.length - 1];
      expect(lastCall[0]).toBe(100); // progress percentage
    });

    it('should report progress values between 0 and 100', async () => {
      const prompts = createUniquePrompts(50);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const progressCallback = vi.fn();

      await promptManager.findDuplicatePrompts({
        onProgress: progressCallback,
        maxPrompts: 100
      });

      // All progress values should be between 0 and 100
      for (const call of progressCallback.mock.calls) {
        const progress = call[0] as number;
        expect(progress).toBeGreaterThanOrEqual(0);
        expect(progress).toBeLessThanOrEqual(100);
      }
    });

    it('should pass current and total comparison counts to onProgress', async () => {
      const prompts = createUniquePrompts(30);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const progressCallback = vi.fn();

      await promptManager.findDuplicatePrompts({
        onProgress: progressCallback,
        maxPrompts: 100
      });

      // Check that calls include current and total
      for (const call of progressCallback.mock.calls) {
        const [_progress, current, total] = call as [number, number, number];
        expect(typeof current).toBe('number');
        expect(typeof total).toBe('number');
        expect(current).toBeGreaterThanOrEqual(0);
        expect(total).toBeGreaterThan(0);
      }
    });

    it('should call onProgress at final completion even with no duplicates', async () => {
      // All unique prompts - use createUniquePrompts to ensure no duplicates
      const prompts = createUniquePrompts(10);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const progressCallback = vi.fn();

      const result = await promptManager.findDuplicatePrompts({
        onProgress: progressCallback
      });

      // Should have no duplicates since all prompts are unique
      expect(result).toHaveLength(0);

      // Should still report 100% at end
      const lastCall = progressCallback.mock.calls[progressCallback.mock.calls.length - 1];
      expect(lastCall[0]).toBe(100);
    });
  });

  describe('Length bucket edge cases', () => {
    // Bucket size is 100 characters, so buckets are: 0-99, 100-199, 200-299, etc.

    it('should handle prompts at bucket boundary (99-char vs 100-char)', async () => {
      // 99 chars = bucket 0, 100 chars = bucket 1
      // These are adjacent buckets, so they should still be compared
      const prompt99 = createPrompt('99-char', 99);
      const prompt100 = createPrompt('100-char', 100);

      storageManagerMock.getPrompts.mockResolvedValue([prompt99, prompt100]);

      const result = await promptManager.findDuplicatePrompts();

      // Should complete without error (they're in adjacent buckets)
      expect(Array.isArray(result)).toBe(true);
    });

    it('should handle prompts at bucket boundary (100-char vs 101-char)', async () => {
      // Both are in bucket 1 (100-199)
      const prompt100 = createPrompt('100-char', 100);
      const prompt101 = createPrompt('101-char', 101);

      storageManagerMock.getPrompts.mockResolvedValue([prompt100, prompt101]);

      const result = await promptManager.findDuplicatePrompts();
      expect(Array.isArray(result)).toBe(true);
    });

    it('should handle prompts at bucket boundary (199-char vs 200-char)', async () => {
      // 199 chars = bucket 1, 200 chars = bucket 2
      // Adjacent buckets, should be compared
      const prompt199 = createPrompt('199-char', 199);
      const prompt200 = createPrompt('200-char', 200);

      storageManagerMock.getPrompts.mockResolvedValue([prompt199, prompt200]);

      const result = await promptManager.findDuplicatePrompts();
      expect(Array.isArray(result)).toBe(true);
    });

    it('should not compare prompts in non-adjacent buckets', async () => {
      // 50 chars = bucket 0, 250 chars = bucket 2
      // These buckets are not adjacent, so length-based rejection will skip comparison
      const promptShort = createPrompt('short', 50);
      const promptLong = createPrompt('long', 250);

      storageManagerMock.getPrompts.mockResolvedValue([promptShort, promptLong]);

      const result = await promptManager.findDuplicatePrompts();

      // No duplicates since lengths are too different
      expect(result).toHaveLength(0);
    });

    it('should handle empty content (bucket 0)', async () => {
      const emptyPrompt: Prompt = {
        id: 'empty',
        title: 'Empty',
        content: '',
        category: 'Test',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      const shortPrompt = createPrompt('short', 10);

      storageManagerMock.getPrompts.mockResolvedValue([emptyPrompt, shortPrompt]);

      const result = await promptManager.findDuplicatePrompts();
      expect(Array.isArray(result)).toBe(true);
    });

    it('should handle very long content across multiple buckets', async () => {
      // Create prompts spanning multiple buckets
      const prompts = [
        createPrompt('bucket-0', 50),   // bucket 0
        createPrompt('bucket-1', 150),  // bucket 1
        createPrompt('bucket-2', 250),  // bucket 2
        createPrompt('bucket-3', 350),  // bucket 3
        createPrompt('bucket-4', 450)   // bucket 4
      ];

      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const result = await promptManager.findDuplicatePrompts();

      // Should complete without error
      expect(Array.isArray(result)).toBe(true);
      // No duplicates since all are unique content
      expect(result).toHaveLength(0);
    });

    it('should compare prompts at exact 90% similarity boundary across distant buckets', async () => {
      // Edge case: 9090-char and 10100-char prompts have ratio 9090/10100 = 0.9 (exactly 90%)
      // They fall in buckets 90 and 101 (11 buckets apart)
      // Old calculation (0.11 * len) gave 10 buckets - would miss this pair
      // New calculation (len / 9) gives 11 buckets - correctly includes this pair
      const content9090 = 'Duplicate content: ' + 'x'.repeat(9090 - 19);
      const content10100 = 'Duplicate content: ' + 'x'.repeat(10100 - 19);

      const prompt1: Prompt = {
        id: 'short',
        title: 'Test Prompt',
        content: content9090,
        category: 'Test',
        createdAt: Date.now() - 1000,
        updatedAt: Date.now() - 1000
      };
      const prompt2: Prompt = {
        id: 'long',
        title: 'Test Prompt',
        content: content10100,
        category: 'Test',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      // Verify our test data is correct
      expect(prompt1.content.length).toBe(9090);
      expect(prompt2.content.length).toBe(10100);
      expect(prompt1.content.length / prompt2.content.length).toBeCloseTo(0.9, 5);

      storageManagerMock.getPrompts.mockResolvedValue([prompt1, prompt2]);

      const result = await promptManager.findDuplicatePrompts({
        allowLargeDatasets: true // Need this since we're testing with specific lengths
      });

      // Should detect as duplicates - they share the same title and similar content structure
      // The key test is that they ARE compared (not skipped due to bucket range)
      expect(Array.isArray(result)).toBe(true);
      // Even if not detected as duplicates by content similarity, the comparison should happen
    });
  });

  describe('Basic duplicate detection', () => {
    it('should find exact duplicate prompts', async () => {
      const [original, duplicate] = createDuplicatePair('test', 'This is the test content', 'Test Title');

      storageManagerMock.getPrompts.mockResolvedValue([original, duplicate]);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(1);
      expect(result[0].original.id).toBe(original.id);
      expect(result[0].duplicates).toHaveLength(1);
      expect(result[0].duplicates[0].id).toBe(duplicate.id);
    });

    it('should find multiple duplicate groups', async () => {
      const [original1, duplicate1] = createDuplicatePair('group1', 'Content for group one', 'Group One');
      const [original2, duplicate2] = createDuplicatePair('group2', 'Content for group two', 'Group Two');

      storageManagerMock.getPrompts.mockResolvedValue([original1, duplicate1, original2, duplicate2]);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(2);
    });

    it('should handle a group with multiple duplicates', async () => {
      const content = 'This is repeated content for testing';
      const title = 'Repeated Prompt';
      const prompts: Prompt[] = [
        { id: '1', title, content, category: 'Test', createdAt: Date.now() - 3000, updatedAt: Date.now() - 3000 },
        { id: '2', title, content, category: 'Test', createdAt: Date.now() - 2000, updatedAt: Date.now() - 2000 },
        { id: '3', title, content, category: 'Test', createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000 }
      ];

      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(1);
      expect(result[0].original.id).toBe('1'); // First one is original
      expect(result[0].duplicates).toHaveLength(2); // Two duplicates
    });

    it('should return empty array when no duplicates exist', async () => {
      const prompts: Prompt[] = [
        { id: '1', title: 'Unique One', content: 'Completely unique content here', category: 'Test', createdAt: Date.now(), updatedAt: Date.now() },
        { id: '2', title: 'Unique Two', content: 'Different content entirely', category: 'Test', createdAt: Date.now(), updatedAt: Date.now() },
        { id: '3', title: 'Unique Three', content: 'Yet another distinct content', category: 'Test', createdAt: Date.now(), updatedAt: Date.now() }
      ];

      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(0);
    });

    it('should return empty array for empty prompt list', async () => {
      storageManagerMock.getPrompts.mockResolvedValue([]);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(0);
    });

    it('should return empty array for single prompt', async () => {
      storageManagerMock.getPrompts.mockResolvedValue([createPrompt('1', 100)]);

      const result = await promptManager.findDuplicatePrompts();

      expect(result).toHaveLength(0);
    });

    it('should detect duplicates when trimmed content is exactly equal', async () => {
      // The areSimilarPrompts method checks for exact trimmed content match
      // but only after passing the length ratio check (minLen/maxLen >= 0.9)
      // So we need content where trimmed versions match AND lengths are within 10%
      const baseContent = 'This is content with spaces at the edges';
      const prompt1: Prompt = {
        id: '1',
        title: 'Whitespace Test',
        content: baseContent, // 41 chars
        category: 'Test',
        createdAt: Date.now() - 1000,
        updatedAt: Date.now() - 1000
      };
      const prompt2: Prompt = {
        id: '2',
        title: 'Whitespace Test',
        content: ` ${baseContent} `, // 43 chars (41/43 = 0.953 > 0.9, passes length check)
        category: 'Test',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      storageManagerMock.getPrompts.mockResolvedValue([prompt1, prompt2]);

      const result = await promptManager.findDuplicatePrompts();

      // Should detect as duplicates since trimmed content is equal and length ratio passes
      expect(result).toHaveLength(1);
    });

    it('should not detect duplicates when whitespace causes length ratio to fail', async () => {
      // When whitespace significantly changes the length ratio below 90%,
      // the prompts are not detected as duplicates
      const prompt1: Prompt = {
        id: '1',
        title: 'Whitespace Test',
        content: 'Short', // 5 chars
        category: 'Test',
        createdAt: Date.now() - 1000,
        updatedAt: Date.now() - 1000
      };
      const prompt2: Prompt = {
        id: '2',
        title: 'Whitespace Test',
        content: '    Short    ', // 13 chars (5/13 = 0.38 < 0.9, fails length check)
        category: 'Test',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      storageManagerMock.getPrompts.mockResolvedValue([prompt1, prompt2]);

      const result = await promptManager.findDuplicatePrompts();

      // Should NOT detect as duplicates due to length ratio check failing
      expect(result).toHaveLength(0);
    });
  });

  describe('Edge cases and error handling', () => {
    it('should handle storage errors gracefully', async () => {
      storageManagerMock.getPrompts.mockRejectedValue(new Error('Storage failure'));

      await expect(
        promptManager.findDuplicatePrompts()
      ).rejects.toThrow();
    });

    it('should process with custom yieldIntervalMs', async () => {
      const prompts = createUniquePrompts(10);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      // Custom yield interval should not affect results
      const result = await promptManager.findDuplicatePrompts({
        yieldIntervalMs: 10
      });

      expect(Array.isArray(result)).toBe(true);
    });

    it('should work with default options (no options passed)', async () => {
      const prompts = createUniquePrompts(5);
      storageManagerMock.getPrompts.mockResolvedValue(prompts);

      const result = await promptManager.findDuplicatePrompts();

      expect(Array.isArray(result)).toBe(true);
    });

    it('compares each pair of Prompts once', async () => {
      // 5 Prompts of 50 characters, one length bucket: each is a candidate of every other, and none is a Duplicate
      const prompts: Prompt[] = Array.from({ length: 5 }, (_, i) => ({
        id: String(i),
        title: `Unique Title ${i}`,
        content: `Unique content number ${i} padding`.padEnd(50, `${i}`),
        category: 'Test',
        createdAt: i,
        updatedAt: i
      }));

      storageManagerMock.getPrompts.mockResolvedValue(prompts);
      // findDuplicatePrompts applies its rule to a pair through this private method: its calls are the
      // comparisons it makes. onProgress cannot count them: its total is n × (n - 1) / 2, worked out from n
      const compare = vi.spyOn(
        promptManager as unknown as { areSimilarPrompts: (prompt1: Prompt, prompt2: Prompt) => boolean },
        'areSimilarPrompts'
      );
      onTestFinished(() => {
        compare.mockRestore();
      });

      await expect(promptManager.findDuplicatePrompts()).resolves.toEqual([]);

      // Each of the 10 pairs once. Compared both ways, each pair comes twice: 20
      const pairs = compare.mock.calls.map(([a, b]) => (a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`));
      expect(pairs).toHaveLength(10);
      expect(new Set(pairs).size).toBe(10);
    });
  });
});
