import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { leaveRoom } from '../../test/helpers/full-storage';
import { getMockStorageManager } from '../../test/mocks';
import type { Prompt, PromptIdAsRead } from '../../types';
import { promptIdAsRead } from '../../utils/promptIdAsRead';
import { usePrompts } from '../usePrompts';

describe('usePrompts', () => {
  // Test data with realistic timestamps
  const now = Date.now();
  const oneDayAgo = now - 86400000;
  const twoDaysAgo = now - 172800000;
  const threeDaysAgo = now - 259200000;

  const mockPrompts: Prompt[] = [
    buildPrompt({
      id: '1',
      title: 'React Hooks Guide',
      content: 'Learn about useState and useEffect',
      category: 'Development',
      createdAt: threeDaysAgo,
      updatedAt: twoDaysAgo,
      usageCount: 5,
      lastUsedAt: oneDayAgo
    }),
    buildPrompt({
      id: '2',
      title: 'TypeScript Tips',
      content: 'Advanced TypeScript patterns',
      category: 'Development',
      createdAt: twoDaysAgo,
      updatedAt: oneDayAgo,
      usageCount: 3,
      lastUsedAt: oneDayAgo
    }),
    buildPrompt({
      id: '3',
      title: 'Meeting Notes',
      content: 'Quarterly planning discussion',
      category: 'Work',
      createdAt: oneDayAgo,
      updatedAt: oneDayAgo,
      usageCount: 1,
      lastUsedAt: oneDayAgo
    })
  ];

  beforeEach(async () => {
    // Initialize storage with default data
    await chrome.storage.local.set({
      prompts: [],
      categories: [{ id: 'default', name: 'General' }],
      settings: {
        defaultCategory: 'General',
        sortOrder: 'updatedAt',
        sortDirection: 'desc',
        theme: 'light'
      }
    });
  });

  describe('Loading', () => {
    it('should load prompts on mount', async () => {
      // Arrange - Seed storage with test data
      await chrome.storage.local.set({ prompts: mockPrompts });

      // Act
      const { result } = renderHook(() => usePrompts());

      // Assert - Initially loading
      expect(result.current.loading).toBe(true);
      expect(result.current.prompts).toEqual([]);

      // Wait for prompts to load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toEqual(mockPrompts);
      expect(result.current.error).toBeNull();
    });

    it('should set loading state while fetching', async () => {
      // Arrange - Seed storage
      await chrome.storage.local.set({ prompts: mockPrompts });

      // Act
      const { result } = renderHook(() => usePrompts());

      // Assert - Should be loading
      expect(result.current.loading).toBe(true);
      expect(result.current.prompts).toEqual([]);

      // Wait for loading to complete
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toEqual(mockPrompts);
    });

    it('should handle load errors gracefully', async () => {
      // Arrange - Simulate storage failure
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Failed to load prompts'));

      // Act
      const { result } = renderHook(() => usePrompts());

      // Assert
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.prompts).toEqual([]);

      getSpy.mockRestore();
    });
  });

  describe('CRUD Operations', () => {
    it('should create a new prompt', async () => {
      // Arrange - Seed storage with initial prompts and categories
      await chrome.storage.local.set({
        prompts: mockPrompts,
        categories: [
          { id: 'default', name: 'General' },
          { id: 'dev', name: 'Development' },
          { id: 'work', name: 'Work' },
          { id: 'test', name: 'Test' }
        ]
      });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toHaveLength(3);

      // Act - Create prompt
      await act(async () => {
        await result.current.createPrompt({
          title: 'New Prompt',
          content: 'New content',
          category: 'Test'
        });
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('prompts');
      const prompts = data.prompts as Prompt[];

      expect(prompts).toHaveLength(4);
      expect(prompts.some(p => p.title === 'New Prompt')).toBe(true);
      expect(result.current.prompts).toHaveLength(4);
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    it('should update an existing prompt', async () => {
      // Arrange
      await chrome.storage.local.set({
        prompts: mockPrompts,
        categories: [
          { id: 'default', name: 'General' },
          { id: 'dev', name: 'Development' },
          { id: 'work', name: 'Work' }
        ],
        settings: {
          defaultCategory: 'General',
          sortOrder: 'updatedAt',
          sortDirection: 'desc',
          theme: 'light'
        }
      });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const originalPrompt = result.current.prompts[0];

      // Act - Update prompt
      let written: Prompt | undefined;
      await act(async () => {
        written = await result.current.updatePrompt('1', { title: 'Updated Title' });
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('prompts');
      const prompts = data.prompts as Prompt[];
      const updated = prompts.find(p => p.id === '1');

      expect(updated?.title).toBe('Updated Title');
      // Resolved to the Prompt as stored, its Category, left out of the update, included (My-Prompt-Manager-s4jk)
      expect(written).toEqual(updated);
      expect(written?.category).toBe(originalPrompt.category);
      expect(updated?.updatedAt).toBeGreaterThan(originalPrompt.updatedAt);
      expect(updated?.createdAt).toBe(originalPrompt.createdAt);
      expect(result.current.prompts.find(p => p.id === '1')?.title).toBe('Updated Title');
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    it('should delete a prompt', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toHaveLength(3);

      // Act - Delete prompt
      await act(async () => {
        await result.current.deletePrompt('2');
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('prompts');
      const prompts = data.prompts as Prompt[];

      expect(prompts).toHaveLength(2);
      expect(prompts.find(p => p.id === '2')).toBeUndefined();
      expect(result.current.prompts).toHaveLength(2);
      expect(result.current.prompts.find(p => p.id === '2')).toBeUndefined();
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    it('should toggle the pin of a prompt and persist it', async () => {
      await chrome.storage.local.set({ prompts: mockPrompts });
      const { result } = renderHook(() => usePrompts());
      await waitFor(() => { expect(result.current.prompts).toHaveLength(3); });

      await act(async () => { await result.current.togglePin('2'); });

      let stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored.find(p => p.id === '2')?.pinned).toBe(true);
      expect(stored.find(p => p.id === '2')?.updatedAt).toBe(oneDayAgo);
      expect(result.current.prompts.find(p => p.id === '2')?.pinned).toBe(true);

      await act(async () => { await result.current.togglePin('2'); });

      stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored.find(p => p.id === '2')?.pinned).toBe(false);
      expect(result.current.prompts.find(p => p.id === '2')?.pinned).toBe(false);
    });

    it('should end unpinned after two quick toggles', async () => {
      await chrome.storage.local.set({ prompts: mockPrompts });
      const { result } = renderHook(() => usePrompts());
      await waitFor(() => { expect(result.current.prompts).toHaveLength(3); });

      await act(async () => {
        await Promise.all([result.current.togglePin('2'), result.current.togglePin('2')]);
      });

      const stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored.find(p => p.id === '2')?.pinned).toBe(false);
      expect(result.current.prompts.find(p => p.id === '2')?.pinned).toBe(false);
    });

    it('should reject a failed pin without turning it into a hook error', async () => {
      await chrome.storage.local.set({ prompts: mockPrompts });
      const { result } = renderHook(() => usePrompts());
      await waitFor(() => { expect(result.current.prompts).toHaveLength(3); });

      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Pin failed'));

      await act(async () => {
        await expect(result.current.togglePin('2')).rejects.toThrow();
      });

      expect(result.current.error).toBeNull();
      expect(result.current.prompts.find(p => p.id === '2')?.pinned).not.toBe(true);
      expect(result.current.prompts).toHaveLength(3);

      setSpy.mockRestore();
    });

    it('should refresh prompts list after operations', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toHaveLength(3);

      // Modify storage directly to simulate external change
      const updatedPrompts = [...mockPrompts, buildPrompt({ id: '4', title: 'External Prompt' })];
      await chrome.storage.local.set({ prompts: updatedPrompts });

      // Act - Manually refresh
      await act(async () => {
        await result.current.refreshPrompts();
      });

      // Assert
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.prompts).toHaveLength(4);
      expect(result.current.prompts.some(p => p.title === 'External Prompt')).toBe(true);
    });

    it('should re-throw errors from create operation', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert - Try to create invalid prompt (empty title)
      await act(async () => {
        await expect(
          result.current.createPrompt({
            title: '',
            content: 'Test content',
            category: 'Test'
          })
        ).rejects.toThrow();
      });

      // A failed save is not a load error: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    it('should re-throw errors from update operation', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Simulate storage failure
      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Update failed'));

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.updatePrompt('1', { title: 'New Title' })
        ).rejects.toThrow();
      });

      // A failed save is not a load error: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);

      setSpy.mockRestore();
    });

    it('should re-throw errors from delete operation', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Simulate storage failure
      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Delete failed'));

      // Act & Assert
      await act(async () => {
        await expect(result.current.deletePrompt('1')).rejects.toThrow();
      });

      // A failed save is not a load error: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);

      setSpy.mockRestore();
    });
  });

  describe('Error Handling', () => {
    it('should set error state when operations fail', async () => {
      // Arrange - Simulate storage failure
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Failed to load'));

      // Act
      const { result } = renderHook(() => usePrompts());

      // Assert
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.prompts).toEqual([]);

      getSpy.mockRestore();
    });

    it('should clear error state on successful operation', async () => {
      // Arrange - First load fails
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Initial load failed'));

      const { result } = renderHook(() => usePrompts());

      await waitFor(() => {
        expect(result.current.error).toBeTruthy();
      });

      // Act - Refresh with success (restore real implementation)
      getSpy.mockRestore();
      await chrome.storage.local.set({ prompts: mockPrompts });

      await act(async () => {
        await result.current.refreshPrompts();
      });

      // Assert - Error should be cleared
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeNull();
      expect(result.current.prompts).toEqual(mockPrompts);
    });

    it('should keep the loaded Prompts and no error after a failed save', async () => {
      // Arrange
      await chrome.storage.local.set({ prompts: mockPrompts });

      const { result } = renderHook(() => usePrompts());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Create with error (empty title is invalid)
      await act(async () => {
        try {
          await result.current.createPrompt({
            title: '',
            content: 'Test',
            category: 'Test'
          });
        } catch {
          // Expected to throw
        }
      });

      // Assert
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeNull();
      expect(result.current.prompts).toEqual(mockPrompts);
    });
  });

  describe('State Management', () => {
    it('should maintain prompts state across multiple operations', async () => {
      // Arrange - Add Test category
      await chrome.storage.local.set({
        prompts: mockPrompts,
        categories: [
          { id: 'default', name: 'General' },
          { id: 'dev', name: 'Development' },
          { id: 'work', name: 'Work' },
          { id: 'test', name: 'Test' }
        ]
      });

      const { result } = renderHook(() => usePrompts());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Create a prompt
      await act(async () => {
        await result.current.createPrompt({
          title: 'Fourth Prompt',
          content: 'Fourth content',
          category: 'Test'
        });
      });

      await waitFor(() => {
        expect(result.current.prompts).toHaveLength(4);
      });

      // Act - Delete a prompt
      await act(async () => {
        await result.current.deletePrompt('2');
      });

      // Assert - State should reflect both operations
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Verify through storage
      const data = await chrome.storage.local.get('prompts');
      const prompts = data.prompts as Prompt[];

      expect(prompts).toHaveLength(3);
      expect(prompts.some(p => p.title === 'Fourth Prompt')).toBe(true);
      expect(prompts.find(p => p.id === '2')).toBeUndefined();
      expect(result.current.prompts).toHaveLength(3);
      expect(result.current.prompts.find(p => p.title === 'Fourth Prompt')).toBeDefined();
      expect(result.current.prompts.find(p => p.id === '2')).toBeUndefined();
    });

    it('should handle concurrent operations correctly', async () => {
      // Arrange - Add Test category
      await chrome.storage.local.set({
        prompts: mockPrompts,
        categories: [
          { id: 'default', name: 'General' },
          { id: 'dev', name: 'Development' },
          { id: 'work', name: 'Work' },
          { id: 'test', name: 'Test' }
        ]
      });

      const { result } = renderHook(() => usePrompts());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Create two prompts concurrently
      await act(async () => {
        await Promise.all([
          result.current.createPrompt({
            title: 'Prompt 4',
            content: 'Content 4',
            category: 'Test'
          }),
          result.current.createPrompt({
            title: 'Prompt 5',
            content: 'Content 5',
            category: 'Test'
          })
        ]);
      });

      // Assert - Both prompts should be added
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Verify through storage (tests mutex locking)
      const data = await chrome.storage.local.get('prompts');
      const prompts = data.prompts as Prompt[];

      expect(prompts).toHaveLength(5);
      expect(prompts.some(p => p.title === 'Prompt 4')).toBe(true);
      expect(prompts.some(p => p.title === 'Prompt 5')).toBe(true);
      expect(result.current.prompts).toHaveLength(5);
      expect(result.current.prompts.find(p => p.title === 'Prompt 4')).toBeDefined();
      expect(result.current.prompts.find(p => p.title === 'Prompt 5')).toBeDefined();
    });
  });

  // A Try again's read hung past its bound, a later Try again brought the Library back, then the hung
  // read failed: Error Loading Data came back over a working Library (My-Prompt-Manager-7v5k). Only the
  // newest read counts, the one started last, whatever order the reads end in
  describe('a read that ends after a newer one has started (My-Prompt-Manager-7v5k)', () => {
    /** Prompts read before the newer read started: what a hung read brings back when it ends late */
    const readEarlier = [buildPrompt({ id: 'earlier', title: 'Read before the newer read' })];
    /** Prompts the newer read brings back */
    const readNewer = [buildPrompt({ id: 'newer', title: 'Read by the newer read' })];

    /** The next read of the Prompts, held until the test settles it */
    const holdTheNextRead = (): { succeed: (prompts: Prompt[]) => void; fail: (message: string) => void } => {
      let resolve: (prompts: Prompt[]) => void = () => undefined;
      let reject: (error: Error) => void = () => undefined;
      getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise<Prompt[]>((resolveRead, rejectRead) => {
        resolve = resolveRead;
        reject = rejectRead;
      }));
      return { succeed: (prompts) => { resolve(prompts); }, fail: (message) => { reject(new Error(message)); } };
    };

    /** The hook with mockPrompts read, its opening read ended */
    const loaded = async () => {
      await chrome.storage.local.set({ prompts: mockPrompts });
      const hook = renderHook(() => usePrompts());
      await waitFor(() => { expect(hook.result.current.loading).toBe(false); });
      expect(hook.result.current.prompts).toEqual(mockPrompts);
      return hook;
    };

    it('hung, then failing after a newer read has read the Prompts: the Prompts stay, with no error, and it resolves to the newer outcome, true', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { hungOutcome = result.current.refreshPrompts(); });

      let newerOutcome: boolean | undefined;
      await act(async () => { newerOutcome = await result.current.refreshPrompts(); });
      expect(newerOutcome).toBe(true);

      await act(async () => {
        hung.fail('Storage unavailable');
        await hungOutcome;
      });

      expect(result.current.error).toBeNull();
      expect(result.current.prompts).toEqual(mockPrompts);
      expect(result.current.loading).toBe(false);
      await expect(hungOutcome).resolves.toBe(true);
    });

    // The newer failure stands: the newer read was asked for after whatever the hung one read past (a
    // write, an import, another Try again), and its failure is what the caller was last told. The hung
    // read's Prompts could predate that change, and taking them would leave the error over Prompts
    // that are not the newest read's
    it('hung, then reading the Prompts after a newer read has failed: the newer failure stands, its error kept and the Prompts not replaced by the hung read\'s, and it resolves to false', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(true);
      act(() => { hungOutcome = result.current.refreshPrompts(); });

      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Still unavailable'));
      let newerOutcome: boolean | undefined;
      await act(async () => { newerOutcome = await result.current.refreshPrompts(); });
      expect(newerOutcome).toBe(false);
      expect(result.current.error?.message).toBe('Still unavailable');

      await act(async () => {
        hung.succeed(readEarlier);
        await hungOutcome;
      });

      expect(result.current.error?.message).toBe('Still unavailable');
      expect(result.current.prompts).toEqual(mockPrompts);
      expect(result.current.loading).toBe(false);
      await expect(hungOutcome).resolves.toBe(false);
    });

    it('ending while the newer read is still pending: nothing changes, the hook still loading, and it resolves only once the newer read has ended, to its outcome', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { hungOutcome = result.current.refreshPrompts(); });
      const newer = holdTheNextRead();
      let newerOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { newerOutcome = result.current.refreshPrompts(); });
      let hungResolved = false;
      void hungOutcome.then(() => { hungResolved = true; });

      await act(async () => {
        hung.fail('Storage unavailable');
        await Promise.resolve();
      });

      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.prompts).toEqual(mockPrompts);
      expect(hungResolved).toBe(false);

      await act(async () => {
        newer.succeed(readNewer);
        await newerOutcome;
      });

      expect(result.current.prompts).toEqual(readNewer);
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
      await expect(newerOutcome).resolves.toBe(true);
      await expect(hungOutcome).resolves.toBe(true);
    });

    // The newer read ends after a write shown while it ran (a pin here), so it reads again: the older refresh resolved
    // to the read the write overtook, true, before that read again ended, here failing, and a refused deletion waiting
    // on it said the Library was updated (Copilot 4957573535 and CodeRabbit 4957585971 on PR #887)
    it('overtaken by a newer read that a write shown meanwhile sends to read again: it resolves once that read again has ended, to its outcome', async () => {
      const { result } = await loaded();
      const older = holdTheNextRead();
      let olderOutcome: Promise<boolean> = Promise.resolve(true);
      act(() => { olderOutcome = result.current.refreshPrompts(); });
      const newer = holdTheNextRead();
      let newerOutcome: Promise<boolean> = Promise.resolve(true);
      act(() => { newerOutcome = result.current.refreshPrompts(); });
      await act(async () => { await result.current.togglePin('1'); });
      const readAgain = holdTheNextRead();
      let olderResolved = false;
      void olderOutcome.then(() => { olderResolved = true; });

      await act(async () => {
        older.succeed(readEarlier);
        newer.succeed(mockPrompts);
        await new Promise(resolve => { setTimeout(resolve, 0); });
      });

      // The newer read reads again, and that read has not ended
      expect(getMockStorageManager().getPrompts).toHaveBeenCalledTimes(4);
      expect(olderResolved).toBe(false);
      expect(result.current.loading).toBe(true);
      await act(async () => {
        readAgain.fail('Storage unavailable');
        await newerOutcome;
      });
      await expect(newerOutcome).resolves.toBe(false);
      await expect(olderOutcome).resolves.toBe(false);
      expect(result.current.error?.message).toBe('Storage unavailable');
      expect(result.current.loading).toBe(false);
      // Neither read's Prompts landed: the pin stays shown
      expect(result.current.prompts.find(prompt => prompt.id === '1')?.pinned).toBe(true);
    });

    // A read that started before a write and ends after it can hold the Prompts as they were before it: shown, they
    // took the write back off the screen, and the next edit, opened from the card, wrote what it replaced back over it
    // (Copilot 4957046348 on PR #887). Each writer counts the write it shows (writesShown), so that read's Prompts are
    // not shown and the Prompts are read again; a writer that did not count its write left that read's Prompts on
    // screen (My-Prompt-Manager-idcm)
    it.each([
      {
        write: 'createPrompt',
        run: (hook: ReturnType<typeof usePrompts>) => hook.createPrompt({ title: 'New Prompt', content: 'New content', category: 'General' }),
        shows: (prompts: Prompt[]) => prompts.some(prompt => prompt.title === 'New Prompt')
      },
      {
        write: 'updatePrompt',
        run: (hook: ReturnType<typeof usePrompts>) => hook.updatePrompt('1', { title: 'React Hooks, edited' }),
        shows: (prompts: Prompt[]) => prompts.find(prompt => prompt.id === '1')?.title === 'React Hooks, edited'
      },
      {
        write: 'deletePrompt',
        run: (hook: ReturnType<typeof usePrompts>) => hook.deletePrompt('2'),
        shows: (prompts: Prompt[]) => prompts.length === 2 && !prompts.some(prompt => prompt.id === '2')
      },
      {
        write: 'togglePin',
        run: (hook: ReturnType<typeof usePrompts>) => hook.togglePin('3'),
        shows: (prompts: Prompt[]) => prompts.find(prompt => prompt.id === '3')?.pinned === true
      }
    ])('a read that started before $write and ends after it: its Prompts are not shown, and the Prompts are read again', async ({ run, shows }) => {
      const { result } = await loaded();
      const before = holdTheNextRead();
      let outcome: Promise<boolean> = Promise.resolve(false);
      act(() => { outcome = result.current.refreshPrompts(); });
      await act(async () => { await run(result.current); });
      expect(shows(result.current.prompts)).toBe(true);
      const reads = getMockStorageManager().getPrompts;
      const readsBefore = reads.mock.calls.length;
      const readAgain = holdTheNextRead();

      // The read that started before the write ends, with the Prompts as they were before it
      await act(async () => {
        before.succeed(mockPrompts);
        await new Promise(resolve => { setTimeout(resolve, 0); });
      });

      expect(shows(result.current.prompts)).toBe(true);
      expect(reads.mock.calls.length).toBe(readsBefore + 1);
      await act(async () => {
        readAgain.succeed((await chrome.storage.local.get('prompts')).prompts as Prompt[]);
        await outcome;
      });
      await expect(outcome).resolves.toBe(true);
      expect(shows(result.current.prompts)).toBe(true);
      expect(result.current.loading).toBe(false);
    });
  });

  // Two Prompts stored under one id, storage too full for the read to give the later one an id of its own: the hook
  // shows the write on the card it came from, found by its rank under the id, as StorageManager finds the Prompt. By
  // the id alone, the second card's write was shown on both cards, one Prompt shown twice until the next read
  // (My-Prompt-Manager-idcm)
  describe('two Prompts under one id: the write is shown on the card it came from', () => {
    // Standup notes pinned: unpinning it takes one byte more, `false` for `true`
    const shared = [
      buildPrompt({ id: 'shared', title: 'Weekly report', content: 'Summarize my week.', createdAt: 1_700_000_000_000 }),
      buildPrompt({ id: 'shared', title: 'Standup notes', content: 'What I did yesterday.', createdAt: 1_700_000_010_000, pinned: true }),
      buildPrompt({ id: 'other', title: 'Code review', content: 'Review this diff.' })
    ];

    /**
     * The hook over storage 20 bytes from the quota, too full for the read's new id, 30 bytes more: both cards keep the
     * shared one. And what the second passes on
     */
    const loadedAtTheQuota = async () => {
      await chrome.storage.local.set({ prompts: shared });
      await leaveRoom(20);
      const hook = renderHook(() => usePrompts());
      await waitFor(() => { expect(hook.result.current.loading).toBe(false); });
      const read = hook.result.current.prompts;
      expect(read.map(prompt => prompt.id)).toEqual(['shared', 'shared', 'other']);
      return { result: hook.result, read, second: promptIdAsRead(read, read[1]) };
    };

    it.each([
      {
        write: 'updatePrompt',
        run: (hook: ReturnType<typeof usePrompts>, asRead: PromptIdAsRead) => hook.updatePrompt('shared', { title: 'Standup' }, asRead),
        second: { title: 'Standup', content: 'What I did yesterday.' }
      },
      {
        write: 'togglePin',
        run: (hook: ReturnType<typeof usePrompts>, asRead: PromptIdAsRead) => hook.togglePin('shared', asRead),
        second: { title: 'Standup notes', pinned: false }
      }
    ])('$write of the second card: shown on the second card alone, the first as read', async ({ run, second }) => {
      const { result, read, second: card } = await loadedAtTheQuota();

      await act(async () => { await run(result.current, card); });

      const [first, after, other] = result.current.prompts;
      expect(first).toBe(read[0]);
      expect(after).toMatchObject(second);
      expect(other).toBe(read[2]);
      expect((await chrome.storage.local.get('prompts')).prompts).toMatchObject([{ title: 'Weekly report' }, second, { title: 'Code review' }]);
    });

    it('deletePrompt of the second card: the second card leaves, the first stays', async () => {
      const { result, read, second } = await loadedAtTheQuota();

      await act(async () => { await result.current.deletePrompt('shared', second); });

      expect(result.current.prompts).toEqual([read[0], read[2]]);
      expect(((await chrome.storage.local.get('prompts')).prompts as Prompt[]).map(prompt => prompt.title)).toEqual(['Weekly report', 'Code review']);
    });
  });
});
