import type { Category, DeletedCategory } from '../../types';

/**
 * Test builder for what a mocked StorageManager's deleteCategory resolves to
 *
 * In the extension only StorageManager.deleteCategory makes a DeletedCategory, a nominal type
 * (My-Prompt-Manager-uqrd). A test whose StorageManager is mocked passes this one through to a mocked
 * restoreCategory; a test of the storage itself takes the one deleteCategory resolves to.
 *
 * @param category - The Category deleted
 * @param overrides - Its place among the stored entries (1, after the default Category), the Prompts the
 * deletion moved (none), the ids of those a Prompt it did not move bore too, each with which Prompts under it
 * it moved (none), the other Categories that held its name (none) and the Prompts it gave an id of their own
 * (none)
 * @returns A DeletedCategory with those fields
 *
 * @example
 * ```typescript
 * const deleted = buildDeletedCategory(work, { movedPrompts: [{ id: 'prompt-1', updatedAt: 1, movedAt: 2 }] });
 * vi.mocked(storageMock.deleteCategory).mockResolvedValue(deleted);
 * ```
 */
export function buildDeletedCategory(
  category: Category,
  overrides: Partial<Pick<DeletedCategory, 'index' | 'movedPrompts' | 'sharedWithUnmoved' | 'namesakes' | 'renewedIds'>> = {}
): DeletedCategory {
  return {
    category,
    index: overrides.index ?? 1,
    movedPrompts: overrides.movedPrompts ?? [],
    sharedWithUnmoved: overrides.sharedWithUnmoved ?? [],
    namesakes: overrides.namesakes ?? [],
    renewedIds: overrides.renewedIds ?? []
  } as unknown as DeletedCategory;
}
