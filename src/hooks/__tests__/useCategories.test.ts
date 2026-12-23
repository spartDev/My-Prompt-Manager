import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { buildCategory } from '../../test/builders';
import { getMockStorageManager } from '../../test/mocks';
import type { Category, DeletedCategory } from '../../types';
import { DEFAULT_CATEGORY } from '../../types';
import { useCategories } from '../useCategories';

describe('useCategories', () => {
  const mockCategories: Category[] = [
    buildCategory({ id: 'cat-1', name: DEFAULT_CATEGORY }),
    buildCategory({ id: 'cat-2', name: 'Development', color: '#3B82F6' }),
    buildCategory({ id: 'cat-3', name: 'Design', color: '#8B5CF6' })
  ];

  beforeEach(async () => {
    // Initialize storage with default data
    await chrome.storage.local.set({
      prompts: [],
      categories: [],
      settings: {
        defaultCategory: DEFAULT_CATEGORY,
        sortOrder: 'updatedAt',
        sortDirection: 'desc',
        theme: 'light'
      }
    });
  });

  describe('Loading', () => {
    it('should load categories on mount', async () => {
      // Arrange - Seed storage with test data
      await chrome.storage.local.set({ categories: mockCategories });

      // Act
      const { result } = renderHook(() => useCategories());

      // Assert - Initially loading
      expect(result.current.loading).toBe(true);
      expect(result.current.categories).toEqual([]);
      expect(result.current.error).toBeNull();

      // Wait for categories to load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.categories).toEqual(mockCategories);
      expect(result.current.error).toBeNull();
    });

    it('should set loading state while fetching', async () => {
      // Arrange - Seed storage
      await chrome.storage.local.set({ categories: mockCategories });

      // Act
      const { result } = renderHook(() => useCategories());

      // Assert - Should be loading
      expect(result.current.loading).toBe(true);
      expect(result.current.categories).toEqual([]);

      // Wait for loading to complete
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.categories).toEqual(mockCategories);
    });

    it('should handle load errors gracefully', async () => {
      // Arrange - Simulate storage failure
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Failed to load categories'));

      // Act
      const { result } = renderHook(() => useCategories());

      // Assert - Wait for error state
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.categories).toEqual([]);

      getSpy.mockRestore();
    });
  });

  describe('Creating Categories', () => {
    it('should create a new category', async () => {
      // Arrange - Seed storage
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.categories).toHaveLength(3);

      // Act
      await act(async () => {
        await result.current.createCategory({ name: 'Testing', color: '#10B981' });
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('categories');
      const categories = data.categories as Category[];

      expect(categories).toHaveLength(4);
      expect(categories.some(c => c.name === 'Testing')).toBe(true);
      expect(categories.find(c => c.name === 'Testing')?.color).toBe('#10B981');
      expect(result.current.categories).toHaveLength(4);
      expect(result.current.categories.some(c => c.name === 'Testing')).toBe(true);
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    it('should validate category name is not empty', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.createCategory({ name: '' })
        ).rejects.toThrow();
      });

      // Verify storage unchanged
      const data = await chrome.storage.local.get('categories');
      expect(data.categories).toEqual(mockCategories);
      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should validate category name is unique', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.createCategory({ name: 'Development' })
        ).rejects.toThrow();
      });

      // Verify storage unchanged
      const data = await chrome.storage.local.get('categories');
      expect(data.categories).toEqual(mockCategories);
      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should handle creation errors', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Simulate storage failure
      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Storage quota exceeded'));

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.createCategory({ name: 'New Category' })
        ).rejects.toThrow();
      });

      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);

      setSpy.mockRestore();
    });

    it('should set loading state during creation', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Start creation (don't await yet)
      act(() => {
        void result.current.createCategory({ name: 'Testing' });
      });

      // Assert - Should be loading during creation
      await waitFor(() => {
        expect(result.current.loading).toBe(true);
      });

      // Wait for completion
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Verify category was created
      const data = await chrome.storage.local.get('categories');
      expect((data.categories as Category[]).some(c => c.name === 'Testing')).toBe(true);
    });
  });

  describe('Updating Categories', () => {
    it('should update category name', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act
      await act(async () => {
        await result.current.updateCategory('cat-2', { name: 'Programming' });
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('categories');
      const categories = data.categories as Category[];
      const updated = categories.find(c => c.id === 'cat-2');

      expect(updated?.name).toBe('Programming');
      expect(result.current.categories.find(c => c.id === 'cat-2')?.name).toBe('Programming');
      expect(result.current.error).toBeNull();
    });

    it('should update category color', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act
      await act(async () => {
        await result.current.updateCategory('cat-2', { color: '#EF4444' });
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('categories');
      const categories = data.categories as Category[];
      const updated = categories.find(c => c.id === 'cat-2');

      expect(updated?.color).toBe('#EF4444');
      expect(result.current.categories.find(c => c.id === 'cat-2')?.color).toBe('#EF4444');
    });

    it('should validate unique name on update', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert - Try to rename Development to Design (duplicate)
      await act(async () => {
        await expect(
          result.current.updateCategory('cat-2', { name: 'Design' })
        ).rejects.toThrow();
      });

      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should handle validation errors on update', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.updateCategory('cat-2', { name: '' })
        ).rejects.toThrow();
      });

      // Verify storage unchanged
      const data = await chrome.storage.local.get('categories');
      expect(data.categories).toEqual(mockCategories);
      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should handle update errors', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert - Try to update non-existent category
      await act(async () => {
        await expect(
          result.current.updateCategory('invalid-id', { name: 'New Name' })
        ).rejects.toThrow();
      });

      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should maintain other categories when updating one', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const initialCategoryCount = result.current.categories.length;

      // Act
      await act(async () => {
        await result.current.updateCategory('cat-2', { name: 'Updated' });
      });

      // Assert - Same number of categories
      expect(result.current.categories).toHaveLength(initialCategoryCount);
      expect(result.current.categories.find(c => c.id === 'cat-1')).toEqual(mockCategories[0]);
      expect(result.current.categories.find(c => c.id === 'cat-3')).toEqual(mockCategories[2]);
    });
  });

  describe('Deleting Categories', () => {
    it('should delete a category', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      const initialCount = result.current.categories.length;

      // Act
      await act(async () => {
        await result.current.deleteCategory('cat-2');
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get('categories');
      const categories = data.categories as Category[];

      expect(categories).toHaveLength(initialCount - 1);
      expect(categories.find(c => c.id === 'cat-2')).toBeUndefined();
      expect(result.current.categories).toHaveLength(initialCount - 1);
      expect(result.current.categories.find(c => c.id === 'cat-2')).toBeUndefined();
      expect(result.current.error).toBeNull();
    });

    it('should handle deletion errors', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Simulate storage failure
      const setSpy = vi.spyOn(chrome.storage.local, 'set');
      setSpy.mockRejectedValueOnce(new Error('Cannot delete the default category'));

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.deleteCategory('cat-1')
        ).rejects.toThrow();
      });

      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();

      setSpy.mockRestore();
    });

    it('should handle category not found error', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act & Assert
      await act(async () => {
        await expect(
          result.current.deleteCategory('invalid-id')
        ).rejects.toThrow();
      });

      // A refused or failed change is not a failed read: App would replace the Library with an error screen
      expect(result.current.error).toBeNull();
    });

    it('should maintain remaining categories after deletion', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act
      await act(async () => {
        await result.current.deleteCategory('cat-2');
      });

      // Assert - Other categories still exist
      expect(result.current.categories.find(c => c.id === 'cat-1')).toEqual(mockCategories[0]);
      expect(result.current.categories.find(c => c.id === 'cat-3')).toEqual(mockCategories[2]);
    });

    it('should set loading state during deletion', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Start deletion (don't await yet)
      act(() => {
        void result.current.deleteCategory('cat-2');
      });

      // Assert - Should be loading during deletion
      await waitFor(() => {
        expect(result.current.loading).toBe(true);
      });

      // Wait for completion
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Verify category was deleted
      const data = await chrome.storage.local.get('categories');
      expect((data.categories as Category[]).find(c => c.id === 'cat-2')).toBeUndefined();
    });
  });

  // The stored place of a deleted Category counts every stored entry, those that are not a Category
  // too, which no read shows: the Undo shows it where a fresh read does (My-Prompt-Manager-d8e9)
  describe('Undo of a deletion, an entry that is not a Category stored before it (My-Prompt-Manager-d8e9)', () => {
    const stored: unknown[] = [
      buildCategory({ id: 'cat-1', name: DEFAULT_CATEGORY }),
      null,
      buildCategory({ id: 'work', name: 'Work', color: '#3B82F6' }),
      buildCategory({ id: 'notes', name: 'Notes', color: '#8B5CF6' })
    ];
    const names = (categories: readonly Category[]): string[] => categories.map(category => category.name);
    const beforeTheUndo = [DEFAULT_CATEGORY, 'Notes'];
    const afterTheUndo = [DEFAULT_CATEGORY, 'Work', 'Notes'];

    /** The hook with `stored` read and Work deleted, and the names of every list it renders from then on */
    const workDeleted = async () => {
      await chrome.storage.local.set({ categories: stored });
      const shown: string[][] = [];
      const hook = renderHook(() => {
        const categories = useCategories();
        shown.push(names(categories.categories));
        return categories;
      });
      await waitFor(() => { expect(hook.result.current.loading).toBe(false); });
      let deleted: DeletedCategory | undefined;
      await act(async () => { deleted = await hook.result.current.deleteCategory('work'); });
      if (!deleted) {
        throw new Error('Work was not deleted');
      }
      expect(names(hook.result.current.categories)).toEqual(beforeTheUndo);
      shown.length = 0;
      return { result: hook.result, deleted, shown };
    };

    it('puts the Category back where a fresh read of the Categories shows it', async () => {
      const { result, deleted } = await workDeleted();

      await act(async () => { await result.current.restoreCategory(deleted); });

      const freshRead = await StorageManager.getInstance().getCategories();
      expect(names(freshRead)).toEqual(afterTheUndo);
      expect(result.current.categories).toEqual(freshRead);
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    // The read after the restore is held, so any list the hook shows between the restore's write and
    // that read is rendered and recorded
    it('shows no other order on the way: the list from before the Undo, then the fresh read', async () => {
      const { result, deleted, shown } = await workDeleted();
      const storage = getMockStorageManager();
      let letTheReadEnd: () => void = () => undefined;
      const readHeld = new Promise<void>((resolve) => { letTheReadEnd = resolve; });
      let reading = false;
      storage.getCategories.mockImplementationOnce(async () => {
        reading = true;
        await readHeld;
        return StorageManager.prototype.getCategories.call(storage);
      });

      let restoring: Promise<unknown> = Promise.resolve();
      act(() => { restoring = result.current.restoreCategory(deleted); });
      let ended = false;
      void restoring.then(() => { ended = true; });
      await waitFor(() => { expect(reading || ended).toBe(true); });
      await act(async () => {
        letTheReadEnd();
        await restoring;
      });

      expect(names(result.current.categories)).toEqual(afterTheUndo);
      expect([...new Set(shown.map(list => list.join(', ')))]).toEqual([beforeTheUndo.join(', '), afterTheUndo.join(', ')]);
    });

    it('stored, then the Categories not read again: it resolves to the restored Category, and the failed read is the error, as every failed read of the Categories', async () => {
      const { result, deleted } = await workDeleted();
      getMockStorageManager().getCategories.mockRejectedValueOnce(new Error('Storage unavailable'));

      let restored: Category | undefined;
      await act(async () => { restored = await result.current.restoreCategory(deleted); });

      expect(restored?.name).toBe('Work');
      expect(result.current.error?.message).toBe('Storage unavailable');
      expect(result.current.loading).toBe(false);
      expect(names(await StorageManager.getInstance().getCategories())).toEqual(afterTheUndo);
    });

    // A Category given the deleted one's name during the Undo's 6 s refuses the restore. Still loading,
    // New would stay disabled, and an empty Library on Loading your prompts..., which shows only while
    // there is no Prompt to show (My-Prompt-Manager-nj6u, My-Prompt-Manager-21d9).
    // The name is taken in another popup or side panel: a creation in this one would show Category
    // created, which replaces the Undo. This one reads the Categories again when the user leaves
    // Settings, which leaves the Undo shown
    it('refused, a Category of that name created meanwhile elsewhere: it rejects, and the hook stops loading, with no error, its list as it was and no read of the Categories', async () => {
      const { result, deleted } = await workDeleted();
      await StorageManager.getInstance().saveCategory({ name: 'Work', color: '#10B981' });
      await act(async () => { await result.current.refreshCategories(); });
      const listBeforeTheUndo = result.current.categories;
      expect(names(listBeforeTheUndo)).toEqual([...beforeTheUndo, 'Work']);
      const reads = getMockStorageManager().getCategories;
      const readsBeforeTheUndo = reads.mock.calls.length;

      await act(async () => {
        await expect(result.current.restoreCategory(deleted)).rejects.toThrow('already exists');
      });

      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.categories).toEqual(listBeforeTheUndo);
      expect(reads).toHaveBeenCalledTimes(readsBeforeTheUndo);
    });

    it('a read started before the Undo that ends after it does not bring back the list from before the Undo', async () => {
      const { result, deleted } = await workDeleted();
      let endTheEarlierRead: (categories: Category[]) => void = () => undefined;
      getMockStorageManager().getCategories.mockImplementationOnce(() => new Promise<Category[]>((resolve) => { endTheEarlierRead = resolve; }));
      let earlier: Promise<boolean> = Promise.resolve(false);
      act(() => { earlier = result.current.refreshCategories(); });
      const listBeforeTheUndo = result.current.categories;

      await act(async () => { await result.current.restoreCategory(deleted); });
      await act(async () => {
        endTheEarlierRead(listBeforeTheUndo);
        await earlier;
      });

      expect(names(result.current.categories)).toEqual(afterTheUndo);
    });
  });

  // Two Categories with one id, which only a hand edit leaves: the storage deleted the first alone while
  // the hook took every Category with that id off the screen, and the Undo was refused, the other holding
  // the id (My-Prompt-Manager-szi4)
  describe('two Categories stored with one id', () => {
    const stored = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];

    it('deleting the first leaves the hook\'s list as stored, and the Undo puts it back beside the other', async () => {
      const work = buildCategory({ id: 'work', name: 'Work', color: '#3B82F6' });
      await chrome.storage.local.set({
        categories: [buildCategory({ id: 'cat-1', name: DEFAULT_CATEGORY }), work, buildCategory({ id: 'work', name: 'Other', color: '#8B5CF6' })]
      });
      const { result } = renderHook(() => useCategories());
      await waitFor(() => { expect(result.current.loading).toBe(false); });
      expect(result.current.categories.map(category => category.name)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);

      let deleted: DeletedCategory | undefined;
      await act(async () => { deleted = await result.current.deleteCategory('work'); });

      expect(deleted?.category).toEqual(work);
      expect(result.current.categories).toEqual(await stored());
      expect(result.current.categories.map(category => category.name)).toEqual([DEFAULT_CATEGORY, 'Other']);

      await act(async () => {
        if (deleted) {
          await result.current.restoreCategory(deleted);
        }
      });

      expect(result.current.categories).toEqual(await stored());
      expect(result.current.categories.map(category => category.name)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
      expect(result.current.error).toBeNull();
    });
  });

  describe('Refresh Categories', () => {
    it('should refresh categories list', async () => {
      // Arrange
      const initialCategories = [mockCategories[0]];
      await chrome.storage.local.set({ categories: initialCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.categories).toEqual(initialCategories);

      // Update storage directly to simulate external change
      await chrome.storage.local.set({ categories: mockCategories });

      // Act
      await act(async () => {
        await result.current.refreshCategories();
      });

      // Assert
      expect(result.current.categories).toEqual(mockCategories);
    });

    it('should handle refresh errors', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Simulate storage failure on refresh
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Failed to refresh categories'));

      // Act
      await act(async () => {
        await result.current.refreshCategories();
      });

      // Assert
      await waitFor(() => {
        expect(result.current.error).toBeTruthy();
      });

      getSpy.mockRestore();
    });
  });

  describe('Error State Management', () => {
    it('should keep the loaded Categories and no error after a refused creation', async () => {
      // Arrange
      await chrome.storage.local.set({ categories: mockCategories });

      const { result } = renderHook(() => useCategories());

      // Wait for initial load
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Act - Create with error (empty name)
      await act(async () => {
        await expect(
          result.current.createCategory({ name: '' })
        ).rejects.toThrow();
      });

      // Assert - The refusal reached the caller; nothing says the Categories could not be read
      expect(result.current.error).toBeNull();
      expect(result.current.categories).toEqual(mockCategories);
    });

    it('should keep the error of a failed read until the Categories are read again', async () => {
      // Arrange - Simulate initial load error
      const getSpy = vi.spyOn(chrome.storage.local, 'get');
      getSpy.mockRejectedValueOnce(new Error('Initial load error'));

      const { result } = renderHook(() => useCategories());

      // Wait for initial load error
      await waitFor(() => {
        expect(result.current.error).toBeTruthy();
      });

      // Restore normal storage behavior
      getSpy.mockRestore();
      await chrome.storage.local.set({ categories: mockCategories });

      // Act - A creation that works does not read the Categories
      await act(async () => {
        await result.current.createCategory({ name: 'New Category' });
      });

      // Assert - Still not read
      expect(result.current.error).toBeTruthy();

      // Act - Read again
      await act(async () => {
        await result.current.refreshCategories();
      });

      // Assert - Read, with the Category created meanwhile
      expect(result.current.error).toBeNull();
      expect(result.current.categories.map(category => category.name)).toEqual([...mockCategories.map(category => category.name), 'New Category']);
    });
  });

  // As in usePrompts: only the newest read counts, the one started last, whatever order the reads end
  // in, so a hung read that ends late never brings Error Loading Data back (My-Prompt-Manager-7v5k)
  describe('a read that ends after a newer one has started (My-Prompt-Manager-7v5k)', () => {
    /** Categories read before the newer read started: what a hung read brings back when it ends late */
    const readEarlier = [buildCategory({ id: 'earlier', name: 'Read before the newer read' })];
    /** Categories the newer read brings back */
    const readNewer = [buildCategory({ id: 'newer', name: 'Read by the newer read' })];

    /** The next read of the Categories, held until the test settles it */
    const holdTheNextRead = (): { succeed: (categories: Category[]) => void; fail: (message: string) => void } => {
      let resolve: (categories: Category[]) => void = () => undefined;
      let reject: (error: Error) => void = () => undefined;
      getMockStorageManager().getCategories.mockImplementationOnce(() => new Promise<Category[]>((resolveRead, rejectRead) => {
        resolve = resolveRead;
        reject = rejectRead;
      }));
      return { succeed: (categories) => { resolve(categories); }, fail: (message) => { reject(new Error(message)); } };
    };

    /** The hook with mockCategories read, its opening read ended */
    const loaded = async () => {
      await chrome.storage.local.set({ categories: mockCategories });
      const hook = renderHook(() => useCategories());
      await waitFor(() => { expect(hook.result.current.loading).toBe(false); });
      expect(hook.result.current.categories).toEqual(mockCategories);
      return hook;
    };

    it('hung, then failing after a newer read has read the Categories: the Categories stay, with no error, and it resolves to the newer outcome, true', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { hungOutcome = result.current.refreshCategories(); });

      let newerOutcome: boolean | undefined;
      await act(async () => { newerOutcome = await result.current.refreshCategories(); });
      expect(newerOutcome).toBe(true);

      await act(async () => {
        hung.fail('Storage unavailable');
        await hungOutcome;
      });

      expect(result.current.error).toBeNull();
      expect(result.current.categories).toEqual(mockCategories);
      expect(result.current.loading).toBe(false);
      await expect(hungOutcome).resolves.toBe(true);
    });

    // The newer failure stands, as in usePrompts: the newer read was asked for after whatever the hung
    // one read past, and its failure is what the caller was last told
    it('hung, then reading the Categories after a newer read has failed: the newer failure stands, its error kept and the Categories not replaced by the hung read\'s, and it resolves to false', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(true);
      act(() => { hungOutcome = result.current.refreshCategories(); });

      getMockStorageManager().getCategories.mockRejectedValueOnce(new Error('Still unavailable'));
      let newerOutcome: boolean | undefined;
      await act(async () => { newerOutcome = await result.current.refreshCategories(); });
      expect(newerOutcome).toBe(false);
      expect(result.current.error?.message).toBe('Still unavailable');

      await act(async () => {
        hung.succeed(readEarlier);
        await hungOutcome;
      });

      expect(result.current.error?.message).toBe('Still unavailable');
      expect(result.current.categories).toEqual(mockCategories);
      expect(result.current.loading).toBe(false);
      await expect(hungOutcome).resolves.toBe(false);
    });

    it('ending while the newer read is still pending: nothing changes, the hook still loading, and it resolves only once the newer read has ended, to its outcome', async () => {
      const { result } = await loaded();
      const hung = holdTheNextRead();
      let hungOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { hungOutcome = result.current.refreshCategories(); });
      const newer = holdTheNextRead();
      let newerOutcome: Promise<boolean> = Promise.resolve(false);
      act(() => { newerOutcome = result.current.refreshCategories(); });
      let hungResolved = false;
      void hungOutcome.then(() => { hungResolved = true; });

      await act(async () => {
        hung.fail('Storage unavailable');
        await Promise.resolve();
      });

      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.categories).toEqual(mockCategories);
      expect(hungResolved).toBe(false);

      await act(async () => {
        newer.succeed(readNewer);
        await newerOutcome;
      });

      expect(result.current.categories).toEqual(readNewer);
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(false);
      await expect(newerOutcome).resolves.toBe(true);
      await expect(hungOutcome).resolves.toBe(true);
    });
  });
});
