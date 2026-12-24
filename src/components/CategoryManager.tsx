import type { AnimationEvent, FC, ReactNode } from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { categoryColorOf, getColorName, nextCategoryColor } from '../constants/colors';
import { useCategorySheet } from '../hooks/useCategorySheet';
import { keyboardInOpenDialog } from '../hooks/useModalFocus';
import { categoryColorForcedColors } from '../theme/forcedColors';
import { type AppError, type Category, DEFAULT_CATEGORY, type Prompt } from '../types';
import { cn, Logger, toError } from '../utils';
import { isCategoriesEmpty } from '../utils/emptyStates';
import { keyboardOnAnElement } from '../utils/keyboard';

import CategorySheet from './CategorySheet';
import ConfirmDialog from './ConfirmDialog';
import CategoriesEmpty from './emptyStates/CategoriesEmpty';
import SectionHeader from './SectionHeader';
import { ROW_CONTROL_RING_CLASSES } from './settings/rowStyles';
import ViewHeader from './ViewHeader';

interface CategoryManagerProps {
  categories: Category[];
  /** The Library's Prompts, to tell how many each Category holds */
  prompts: Prompt[];
  /**
   * Creates a Category and resolves to it as stored; rejects with the AppError when it is refused
   * or fails. `trigger` gets the keyboard back if a full storage warning opens.
   */
  onCreateCategory: (category: { name: string; color: string }, trigger: HTMLElement | null) => Promise<Category>;
  onUpdateCategory: (id: string, updates: Partial<Category>) => Promise<void>;
  /** Deletes a Category; the Notification that confirms it offers Undo */
  onDeleteCategory: (category: Category) => Promise<void>;
  /** Ask before deleting: there is no Undo, the Notifications being off */
  confirmDelete?: boolean;
  /** Told when the sheet opens and closes, so App can put what it draws outside this view (the tab bar) out of reach */
  onSheetOpenChange?: (open: boolean) => void;
  /**
   * The Category an Undo brings back (My-Prompt-Manager-zqfe), or, once the Undo has merged it into
   * the Category that holds its name, that one (My-Prompt-Manager-yqhd). Undo left with its
   * Notification, the keyboard with it: the list of Categories takes it ("Create a category" with no
   * Category of the user's) while the Category comes back, then the Category's row as it shows, if
   * the keyboard is still where it waited; the Default Category, whose row takes no keyboard, leaves it
   * where it waited, or gives it there when it is on no element; then onRestoreLanded
   */
  restoringId?: string | null;
  onRestoreLanded?: () => void;
  /**
   * Escape closed the Notification of a deletion with the keyboard on its Undo, bringing nothing back
   * (My-Prompt-Manager-3k82): the list of Categories takes the keyboard, "Create a category" in the empty
   * Categories, where a pressed Undo's waits, if it is on no element; then onListFocused
   */
  focusList?: boolean;
  onListFocused?: () => void;
  context?: 'popup' | 'sidepanel';
  /**
   * The Notification in the room the Section makes for it under its header, or null while it has none or
   * floats over the open sheet: App gives it under 360px (SectionHeader's `notification`,
   * My-Prompt-Manager-dmoc). Left out, it floats
   */
  notification?: ReactNode;
}

/** The Category a deletion leaves the keyboard to: the next editable one, else the one before */
const neighbourOf = (categories: Category[], deleted: Category): Category | undefined => {
  const editable = categories.filter(category => category.name !== DEFAULT_CATEGORY);
  const index = editable.findIndex(category => category.id === deleted.id);
  return editable[index + 1] ?? editable[index - 1];
};

const isStorageFull = (error: unknown): boolean =>
  (error as Partial<AppError> | null)?.type === 'STORAGE_QUOTA_EXCEEDED';

const prefersReducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The focus ring of a Category row (My-Prompt-Manager-znxp): the list's card clips its rows, so the ring
 * is drawn 3px inside the row, clear of the dividers and the card's border. The last row rounds its
 * bottom as the inside of the card does (rounded-2xl less its 1px border), so the card's corners do not
 * cut the ring and its hover fill meets the card's edge; the card's top corners are its title's, never a row's
 */
const CATEGORY_ROW_FOCUS_CLASSES = `${ROW_CONTROL_RING_CLASSES} last:rounded-b-[calc(var(--radius-2xl)-1px)]`;

/**
 * The ring of the row the Category sheet edits, in forced colors (My-Prompt-Manager-p4s1). Outside them it is
 * an inset box-shadow in the Category's color, which forced colors compute to none, so a user in a contrast
 * theme could not tell which Category the sheet edits. There it is a 2px outline in CanvasText, a system
 * color, kept, drawn where the shadow is, along the row's edges inside it, clear of its focus ring, 3px
 * inside it. Not Highlight, the color of the keyboard's ring: seen through the sheet's backdrop, Canvas at the
 * alpha of the app's theme (45% in the light theme, 70% in the dark one), it reads less than CanvasText
 * against the row with either theme in either contrast theme
 */
const EDITED_ROW_FORCED_COLORS = 'forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[CanvasText]';

const PlusIcon = (
  <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/**
 * The Categories section: the list of Categories, each one opening the Category sheet to rename,
 * recolor or delete it, and "Add category" below, which opens the sheet to create one. With only
 * the Default Category it shows its empty state instead.
 */
const CategoryManager: FC<CategoryManagerProps> = ({
  categories,
  prompts,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
  confirmDelete = false,
  onSheetOpenChange,
  restoringId = null,
  onRestoreLanded,
  focusList = false,
  onListFocused,
  context = 'popup',
  notification
}) => {
  const listTitleId = useId();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const [confirming, setConfirming] = useState<Category | null>(null);

  // A Category that appears in the list pops in: one created here once the sheet has gone, or one
  // back from Undo at once. The first list is the one already there, which does not pop.
  const [knownIds, setKnownIds] = useState<ReadonlySet<string>>(() => new Set(categories.map(c => c.id)));
  const [appearing, setAppearing] = useState<{ id: string; waiting: boolean } | null>(null);

  const reveal = useCallback((id: string) => {
    rowRefs.current.get(id)?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, []);

  // Open, the sheet is the one dialog: App's tab bar goes out of reach with this view, until it closes
  // or this view goes away. App hears it in the update that opens or closes the sheet, so the
  // Notification a save or a deletion shows as the sheet closes is put in the Section's room from its
  // first commit, never floating above the sheet first (My-Prompt-Manager-dmoc)
  const sheet = useCategorySheet({
    onClosed: () => {
      setAppearing(prev => (prev?.waiting ? { id: prev.id, waiting: false } : prev));
    },
    onOpenChange: onSheetOpenChange
  });

  // This view going away with its sheet open gives App its tab bar back
  useEffect(() => {
    if (!sheet.isOpen) {return;}
    return () => { onSheetOpenChange?.(false); };
  }, [sheet.isOpen, onSheetOpenChange]);

  // Ids compared to ids: two Categories with one id would never number as the set of their ids, and the
  // Section would render again without end (My-Prompt-Manager-c5p0)
  const currentIds = new Set(categories.map(category => category.id));
  const newIds = [...currentIds].filter(id => !knownIds.has(id));
  if (currentIds.size !== knownIds.size || newIds.length > 0) {
    const added = knownIds.size > 0 ? newIds[0] : undefined;
    setKnownIds(currentIds);
    if (added !== undefined) {
      setAppearing({ id: added, waiting: sheet.isMounted });
    }
  }

  // The list scrolls to the row as it pops, which may be below the fold
  useEffect(() => {
    if (appearing && !appearing.waiting) {
      reveal(appearing.id);
    }
  }, [appearing, reveal]);

  const handleAppeared = (event: AnimationEvent<HTMLElement>) => {
    // pop is shared: only the row's own animation settles it, not one bubbling up from inside it
    if (event.target === event.currentTarget && event.animationName === 'pop') {
      setAppearing(null);
    }
  };

  // One deletion at a time: a second click would fail, and its failure Notification would replace
  // the one that offers Undo
  const deletingRef = useRef(false);
  // The same, drawn: the sheet stays frozen until the deletion ends
  const [deleting, setDeleting] = useState(false);

  const handleSubmit = async (): Promise<void> => {
    // A deletion runs and closes the sheet when it ends: there is nothing left to save
    if (deletingRef.current) {return;}
    const { mode, name, color, category } = sheet;

    if (mode === 'create') {
      try {
        await onCreateCategory({ name, color }, addButtonRef.current);
      } catch (error) {
        // A full storage opens its own warning, which takes the place of the sheet
        if (isStorageFull(error)) {
          sheet.close();
          return;
        }
        throw error;
      }
      sheet.close();
      return;
    }

    // Admission trims the name, so spaces around it are no change. A Category with no color keeps none until
    // a swatch is picked: its grey is drawn, never written (My-Prompt-Manager-pvb5)
    const updates: Partial<Category> = {
      ...(name.trim() !== category.name && { name }),
      ...(color !== undefined && color !== category.color && { color })
    };
    if (Object.keys(updates).length > 0) {
      await onUpdateCategory(category.id, updates);
    }
    sheet.close();
  };

  // While a deletion runs, the sheet that started it stays open: its end closes that sheet, not another
  const closeSheet = useCallback(() => {
    if (!deletingRef.current) {
      sheet.close();
    }
  }, [sheet.close]);

  const deleteNow = async (category: Category): Promise<void> => {
    if (deletingRef.current) {return;}
    deletingRef.current = true;
    setDeleting(true);
    const neighbour = neighbourOf(categories, category);
    try {
      await onDeleteCategory(category);
    } catch (error) {
      // The failure Notification says why; the sheet stays open
      Logger.error('Failed to delete category', toError(error), { component: 'CategoryManager' });
      return;
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
    // Closed now, so the screen behind is no longer inert when it takes the focus
    flushSync(() => { sheet.close(); });
    // The row that opened the sheet is gone: the keyboard goes to the one that took its place
    (neighbour ? rowRefs.current.get(neighbour.id) : addButtonRef.current)?.focus();
  };

  const handleDelete = () => {
    const category = sheet.category;
    if (!category) {return;}
    if (confirmDelete) {
      setConfirming(category);
      return;
    }
    void deleteNow(category);
  };

  const handleConfirmDelete = () => {
    const category = confirming;
    setConfirming(null);
    if (category) {
      void deleteNow(category);
    }
  };

  const editedId = sheet.isMounted ? sheet.category?.id : undefined;
  const promptCount = sheet.category
    ? prompts.filter(prompt => prompt.category === sheet.category?.name).length
    : 0;

  // With only the Default Category, the Section shows its empty state in place of the list
  const empty = isCategoriesEmpty(categories);

  // The first Category of the user replaces the empty state by the list, and "Add category" takes the
  // keyboard from what had it there (My-Prompt-Manager-4qxy):
  // - "Create a category" or a starter, gone with the empty state, or the Category sheet "Create a category"
  //   opened, whose own way back, to its opener, then finds nothing: once no sheet is open ('noSheet', below);
  // - the storage warning a creation refused for a full storage opened, whose way back, to the starter or
  //   "Create a category" that started it, finds nothing either: as it leaves, in the commit that removes it,
  //   if it leaves the keyboard on no element ('dialogClosed'); while it is open, it keeps the keyboard.
  // With the keyboard elsewhere, or on no element, nothing moves: the tab the user pressed keeps it as
  // Categories show the empty state, then the Categories of a Backup restored from Settings, read as
  // Settings is left. Where the keyboard is goes read while rendering, before the commit removes anything,
  // through ids, as a ref is not read while rendering
  const contentId = useId();
  const sheetId = useId();
  const keyboardInContent = document.getElementById(contentId)?.contains(document.activeElement) ?? false;
  const keyboardInSheet = document.getElementById(sheetId)?.contains(document.activeElement) ?? false;
  const keyboardInDialog = keyboardInOpenDialog();
  const shownEmptyRef = useRef(empty);
  const focusAddRef = useRef<false | 'noSheet' | 'dialogClosed'>(false);
  useLayoutEffect(() => {
    if (shownEmptyRef.current && !empty) {
      if (keyboardInContent || keyboardInSheet) {
        focusAddRef.current = 'noSheet';
      } else {
        focusAddRef.current = keyboardInDialog ? 'dialogClosed' : false;
      }
    }
    shownEmptyRef.current = empty;
    if (focusAddRef.current === 'dialogClosed' && !keyboardInOpenDialog()) {
      focusAddRef.current = false;
      if (!keyboardOnAnElement()) {
        addButtonRef.current?.focus();
      }
    }
  });

  // Undo, pressed, has left with its Notification while the Category comes back: the keyboard it had
  // waits on the list of Categories ("Create a category" in the empty Categories), taken in the commit
  // that removes Undo, then goes to the Category's row in the commit that shows it, unless the user has
  // moved it meanwhile (My-Prompt-Manager-zqfe). With the keyboard on an element as Undo leaves, nothing
  // moves. The row back from Undo pops in and the list scrolls to it (above), so its focus does not
  // scroll; a row there as the Section shows (Error Loading Data's screen gone) scrolls into view.
  // Merged into the Default Category, whose row takes no keyboard and which the empty Categories list in
  // no row, the Undo lands where the keyboard waited, the list or "Create a category", which takes it when
  // it is on no element (Error Loading Data's screen gone) (My-Prompt-Manager-yqhd). The place it waits on
  // can leave with the screen around it, the keyboard still on it: a starter Category created meanwhile
  // arrives first, and the list takes the place of the empty Categories and of "Create a category". The
  // list waits then, in that commit, and "Add category", whose turn comes after this one (below) as the
  // first Category of the user's replaces the empty Categories, leaves it there. A keyboard the user
  // has moved off that place is no longer the wait's: it stays where the user put it, or, removed with a
  // starter pressed, goes to "Add category" as for any first Category (My-Prompt-Manager-b9y9).
  // Read at every commit while it waits, as the rows come back with the Categories
  const listRef = useRef<HTMLElement>(null);
  const restoreWaitRef = useRef<HTMLElement | null>(null);
  // The keyboard moved off the place it waits on to another element (a Tab, a click). A place removed
  // with the keyboard on it leaves it on no element, which no focusin says
  const restoreWaitLeftRef = useRef(false);
  useEffect(() => {
    const note = (event: FocusEvent): void => {
      if (restoreWaitRef.current !== null) {
        restoreWaitLeftRef.current = event.target !== restoreWaitRef.current;
      }
    };
    document.addEventListener('focusin', note);
    return () => { document.removeEventListener('focusin', note); };
  }, []);
  useLayoutEffect(() => {
    if (restoringId === null) {
      restoreWaitRef.current = null;
      restoreWaitLeftRef.current = false;
      return;
    }
    if (categories.some(category => category.id === restoringId && category.name === DEFAULT_CATEGORY)) {
      if (!keyboardOnAnElement()) {
        (listRef.current ?? addButtonRef.current)?.focus({ preventScroll: true });
      }
      restoreWaitRef.current = null;
      onRestoreLanded?.();
      return;
    }
    const row = rowRefs.current.get(restoringId);
    if (row) {
      if (!keyboardOnAnElement() || document.activeElement === restoreWaitRef.current) {
        row.focus({ preventScroll: appearing?.id === restoringId });
      }
      // The first Category of the user's back with no Category sheet open: its row has the keyboard, or
      // the user has moved it, and "Add category" leaves it there. Behind a sheet opened meanwhile, the
      // keyboard is in the sheet, and "Add category" takes it as the sheet closes (above)
      if (!sheet.isOpen) {
        focusAddRef.current = false;
      }
      restoreWaitRef.current = null;
      onRestoreLanded?.();
      return;
    }
    const waiting = restoreWaitRef.current;
    const leftWithTheKeyboard = waiting !== null && !waiting.isConnected && !restoreWaitLeftRef.current;
    if ((waiting === null || leftWithTheKeyboard) && !keyboardOnAnElement()) {
      const list = listRef.current;
      const wait = list ?? addButtonRef.current;
      // Noted before it takes the keyboard, so its own focusin counts it as the place, not as a move
      restoreWaitRef.current = wait;
      restoreWaitLeftRef.current = false;
      wait?.focus({ preventScroll: true });
      if (list !== null && !sheet.isOpen) {
        focusAddRef.current = false;
      }
    }
  });

  // Escape on Undo brings nothing back: the keyboard lands where a pressed Undo's waits, the list or
  // "Create a category", in the commit that removes Undo, and stays there (My-Prompt-Manager-3k82)
  useLayoutEffect(() => {
    if (!focusList) { return; }
    if (!keyboardOnAnElement()) {
      (listRef.current ?? addButtonRef.current)?.focus({ preventScroll: true });
    }
    onListFocused?.();
  }, [focusList, onListFocused]);

  // "Add category" takes the keyboard of the control that left with the empty Categories, or of the sheet that
  // closes ('noSheet', above), in that commit: from a passive effect, which can run after a frame, the keyboard
  // was on the document meanwhile (My-Prompt-Manager-brkf). After the landings of an Undo, which come first. A
  // keyboard the user has moved to another element since stays there
  useLayoutEffect(() => {
    if (empty) {
      focusAddRef.current = false;
    } else if (!sheet.isOpen && focusAddRef.current === 'noSheet') {
      focusAddRef.current = false;
      if (keyboardInSheet || !keyboardOnAnElement()) {
        addButtonRef.current?.focus();
      }
    }
  }, [empty, sheet.isOpen, keyboardInSheet]);

  // The starter that was tapped gets the keyboard back if a full storage warning opens: the empty
  // state, and the starter with it, is still there when a creation fails
  const handleQuickCreate = async (category: { name: string; color: string }, starter: HTMLElement): Promise<void> => {
    try {
      await onCreateCategory(category, starter);
    } catch (error) {
      // The app has said why (a failure Notification, or the storage warning); the empty state holds
      // the starter's busy state on it
      Logger.error('Failed to create starter category', toError(error), { component: 'CategoryManager' });
      throw error;
    }
  };

  const setRowRef = (id: string) => (element: HTMLElement | null) => {
    if (element) {
      rowRefs.current.set(id, element);
    } else {
      rowRefs.current.delete(id);
    }
  };

  return (
    // Behind the open sheet, out of reach: only the sheet's dialog is there for assistive technology.
    // Not during the exit, so the focus can go back to the row or button that opened it.
    <div className="h-full flex flex-col bg-app sheet-behind" data-stepped-back={sheet.isOpen ? '' : undefined} inert={sheet.isOpen}>
      {/* Section header: the number of Categories is the Eyebrow */}
      <SectionHeader
        title="Categories"
        eyebrow={empty ? 'Organize' : `${String(categories.length)} ${categories.length === 1 ? 'category' : 'categories'}`}
        eyebrowLive
        notification={notification}
      >
        {context === 'sidepanel' && (
          <ViewHeader.CloseButton onClick={() => { window.close(); }} context="sidepanel" />
        )}
      </SectionHeader>

      {/* Content: the list card on bg-app, "Add category" below it */}
      <div id={contentId} className={cn('flex-1 overflow-auto', !empty && 'p-4 space-y-4')} data-scroll-container>
        {empty ? (
          <CategoriesEmpty
            onCreate={() => { sheet.openCreate(nextCategoryColor(categories)); }}
            onQuickCreate={handleQuickCreate}
            createButtonRef={addButtonRef}
          />
        ) : (
          <>
          {/* Category List: rows split by dividers. It holds the keyboard of an Undo while the Category
              comes back (tabIndex -1: out of the Tab order), its ring drawn outside the card */}
          <section
            ref={listRef}
            tabIndex={-1}
            aria-labelledby={listTitleId}
            className="bg-card border border-default rounded-2xl shadow-sm overflow-hidden divide-y divide-divider focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <h3 id={listTitleId} className="font-bold text-primary flex items-center space-x-2 p-5">
              <svg className="w-5 h-5 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
              <span className='text-sm'>Your Categories</span>
            </h3>

            {categories.map((category) => {
                const isDefault = category.name === DEFAULT_CATEGORY;
                // Grey for a Category with no color (My-Prompt-Manager-pvb5)
                const swatchColor = categoryColorOf(category.color);
                const content = (
                  <span className="flex items-center space-x-4 flex-1">
                    <span
                      className={cn('w-8 h-8 rounded-lg border border-default shadow-sm', categoryColorForcedColors(swatchColor))}
                      style={{ backgroundColor: swatchColor }}
                      title={getColorName(swatchColor)}
                    />
                    <span className="flex-1">
                      <span className="text-sm font-semibold text-primary">{category.name}</span>
                      {isDefault && (
                        <span className="ml-2 text-xs text-tertiary italic">Default</span>
                      )}
                    </span>
                  </span>
                );
                const rowProps = {
                  'data-testid': 'category-row',
                  'data-category-name': category.name,
                  onAnimationEnd: handleAppeared,
                  className: cn(
                    'relative flex w-full items-center justify-between p-5 text-left transition-colors duration-200',
                    appearing?.id === category.id && (appearing.waiting ? 'opacity-0' : 'animate-category-pop')
                  )
                };

                // The default Category is neither renamed, recolored nor deleted
                if (isDefault) {
                  return (
                    <div key={category.id} ref={setRowRef(category.id)} {...rowProps}>
                      {content}
                    </div>
                  );
                }

                return (
                  <button
                    key={category.id}
                    ref={setRowRef(category.id)}
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`Edit category ${category.name}`}
                    onClick={() => { sheet.openEdit(category); }}
                    {...rowProps}
                    className={cn(rowProps.className, 'cursor-pointer hover:bg-muted', CATEGORY_ROW_FOCUS_CLASSES, editedId === category.id && EDITED_ROW_FORCED_COLORS)}
                    // While the sheet edits it, the row keeps a border of its color, seen behind the backdrop;
                    // in forced colors, which drop the shadow, an outline in CanvasText
                    style={editedId === category.id ? { boxShadow: `inset 0 0 0 2px ${swatchColor}` } : undefined}
                  >
                    {content}
                  </button>
                );
              })}
          </section>

          <button
            ref={addButtonRef}
            type="button"
            aria-haspopup="dialog"
            onClick={() => { sheet.openCreate(nextCategoryColor(categories)); }}
            className="flex w-full h-14 items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-accent text-sm font-bold text-accent hover:bg-card transition-colors focus-interactive"
          >
            {PlusIcon}
            Add category
          </button>
          </>
        )}
      </div>

      {sheet.isMounted && (
        <CategorySheet
          key={sheet.session}
          mode={sheet.mode}
          open={sheet.isOpen}
          paused={confirming !== null}
          deleting={deleting}
          name={sheet.name}
          color={sheet.color}
          promptCount={promptCount}
          onNameChange={sheet.setName}
          onColorChange={sheet.setColor}
          onSubmit={handleSubmit}
          onDelete={handleDelete}
          onClose={closeSheet}
          id={sheetId}
        />
      )}

      {/* With the Notifications off there is no Undo, so a deletion is confirmed first */}
      <ConfirmDialog
        isOpen={confirming !== null}
        onConfirm={handleConfirmDelete}
        onCancel={() => { setConfirming(null); }}
        title="Delete Category"
        message={confirming
          ? `Delete category "${confirming.name}"? All prompts in this category will be moved to "Uncategorized".`
          : ''
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="warning"
      />
    </div>
  );
};

export default CategoryManager;
