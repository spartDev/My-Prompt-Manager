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
 * deletion moved (none) and the other Categories that held its name (none)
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
  overrides: Partial<Pick<DeletedCategory, 'index' | 'movedPrompts' | 'namesakes'>> = {}
): DeletedCategory {
  return {
    category,
    index: overrides.index ?? 1,
    movedPrompts: overrides.movedPrompts ?? [],
    namesakes: overrides.namesakes ?? []
  } as unknown as DeletedCategory;
}
