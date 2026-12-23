import type { FC, MouseEvent } from 'react';
import { useActionState, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import { categoryColorOf, findPresetColor, NO_CATEGORY_COLOR_TEXT, PRESET_COLORS, swatchTextColor } from '../constants/colors';
import { type BusyResult, useBusyButton } from '../hooks/useBusyButton';
import type { CategorySheetMode } from '../hooks/useCategorySheet';
import { useModalFocus } from '../hooks/useModalFocus';
import { CATEGORY_COLOR_FORCED_COLORS, categoryColorForcedColors } from '../theme/forcedColors';
import { cn, formatCount, toError } from '../utils';
import { ignoreHeldEnter } from '../utils/keyboard';

export interface CategorySheetProps {
  mode: CategorySheetMode;
  /** False while the sheet plays its exit: it no longer takes input */
  open: boolean;
  /** Another dialog is on top (the delete confirmation): the sheet is inert and lets go of the keyboard until it closes */
  paused?: boolean;
  /**
   * Edit mode: a deletion of the Category runs, Delete reading "Deleting...". The sheet is frozen until
   * it ends, as during its own create or save. When it worked, its end comes with the sheet closed, in
   * the same task; when it failed, with the sheet still open. An end with the sheet still open is taken
   * as a failure: its busy state is held, the sheet frozen, until RETRY_FAILURE_HOLD_MS after it started
   */
  deleting?: boolean;
  name: string;
  /** The draft color; none for a Category with no color, drawn grey with no preset chosen (My-Prompt-Manager-pvb5) */
  color: string | undefined;
  /** Edit mode: how many Prompts are in the Category */
  promptCount?: number;
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  /**
   * Creates or saves the Category; rejects with the reason to show when it is refused. Create or Save
   * reads "Creating..." or "Saving..." until it settles, and a rejection holds that busy state, frozen,
   * until RETRY_FAILURE_HOLD_MS after the press: the reason then shows under the name, with the idle button
   */
  onSubmit: () => Promise<void>;
  /** Edit mode: asks for the deletion of the Category, which `deleting` then reports */
  onDelete?: () => void;
  /**
   * Closes without saving (Escape, the backdrop, the close button, Cancel); not called while a create,
   * save or deletion runs, nor while the hold of its failure lasts
   */
  onClose: () => void;
  /** The id of its dialog: CategoryManager reads through it, while rendering, whether the sheet has the keyboard */
  id?: string;
}

/** A refusal, shown under the name until the name changes, and which one in a row it is, the first being 1 */
interface Refusal {
  name: string;
  message: string;
  count: number;
}

const CloseIcon = (
  <svg viewBox="0 0 24 24" className="size-3.5 fill-none stroke-current" strokeWidth={2.6} strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

/** A busy button's content (Loading State): the spinner, in its label's color and not read out, then its busy name */
const busyLabel = (label: string) => (
  <span className="flex items-center justify-center gap-2">
    <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
    {label}
  </span>
);

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first character of the name as one sees it (a whole emoji, flag or accented letter), or ? while the name is empty */
const initialOf = (name: string): string => {
  const [first] = graphemes.segment(name.trim());
  return first ? first.segment.toUpperCase() : '?';
};

/**
 * The bottom sheet that creates a Category (2b of the Atelier 1C design) or edits one (2c): a name,
 * one of the 12 Category colors and a live preview of both. It rises from the bottom over a
 * backdrop, keeps the keyboard while it is open, and gives it back to what opened it on close.
 */
const CategorySheet: FC<CategorySheetProps> = ({
  mode,
  open,
  paused = false,
  deleting = false,
  name,
  color,
  promptCount = 0,
  onNameChange,
  onColorChange,
  onSubmit,
  onDelete,
  onClose,
  id
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();

  const isEdit = mode === 'edit';
  const title = isEdit ? 'Edit category' : 'New category';
  const subtitle = isEdit
    ? (promptCount > 0 ? `Used by ${formatCount(promptCount, 'prompt', 'prompts')}` : 'Not used yet')
    : 'Add prompts to it from the editor.';
  const blank = name.trim() === '';
  // A custom color (from before the sheet, or a Backup) is kept, with no swatch chosen; so is no color
  const selectedPreset = color === undefined ? undefined : findPresetColor(color)?.value;
  const previewColor = categoryColorOf(color);

  // Create/Save and Delete keep the keyboard while their write runs: the Loading State of
  // docs/DESIGN_GUIDELINES.md, a failure held RETRY_FAILURE_HOLD_MS from the start (useBusyButton)
  const { run: runSubmit } = useBusyButton();
  const { busy: deletionHeld, run: runDeletion } = useBusyButton();
  // The deletion is CategoryManager's: `deleting` says when it starts and ends, and the sheet still
  // open at its end says it failed. Only its busy state is held: its failure Notification is App's,
  // shown at once
  const endDeletion = useRef<((result: BusyResult) => void) | null>(null);
  useEffect(() => {
    if (deleting) {
      if (!endDeletion.current) {
        void runDeletion(() => new Promise<BusyResult>((resolve) => { endDeletion.current = resolve; }));
      }
      return;
    }
    endDeletion.current?.(open ? () => undefined : undefined);
    endDeletion.current = null;
  }, [deleting, open, runDeletion]);
  // Delete is busy from the deletion's start until it ends, or its failure's hold has passed
  const deletionBusy = deleting || deletionHeld;

  // The action reads these when it runs, which can be after a later render (actions queue up)
  const latestRef = useRef({ name, blank, open, deletionBusy, onSubmit });
  useEffect(() => {
    latestRef.current = { name, blank, open, deletionBusy, onSubmit };
  }, [name, blank, open, deletionBusy, onSubmit]);

  const [refusal, submitAction, submitting] = useActionState(
    async (previous: Refusal | null): Promise<Refusal | null> => {
      const latest = latestRef.current;
      // An empty name does nothing, nor does a submit once the sheet is closing or its Category going
      if (latest.blank || !latest.open || latest.deletionBusy) {return previous;}
      // The hook's own busy state, set inside the action, would wait for the action's end to show:
      // `submitting` is the busy state shown. It lasts as long as run, a refusal's hold included, and
      // the refusal is the action's state, so it comes with the idle button
      let refused: Refusal | null = null;
      await runSubmit(async (): Promise<BusyResult> => {
        try {
          await latest.onSubmit();
          return undefined;
        } catch (err) {
          const reason = {
            name: latest.name,
            message: toError(err).message || 'Failed to save category',
            count: (previous?.count ?? 0) + 1
          };
          return () => {
            // An Enter still held is this refusal, not one more at each repeat, each read out again
            ignoreHeldEnter();
            refused = reason;
          };
        }
      });
      return refused;
    },
    null
  );
  const shownRefusal = refusal?.name === name ? refusal.message : null;
  // A create, save or deletion runs: it holds the draft, so the sheet is frozen until it ends
  const busy = submitting || deletionBusy;

  // While one runs, closing would look like cancelling it: the sheet waits for it to end, and Cancel,
  // Close and the backdrop say so, waiting with the busy button (Loading State, My-Prompt-Manager-shn5)
  const dismiss = () => {
    if (!busy) {
      onClose();
    }
  };

  // Nor does a deletion start alongside a save: whichever ended first would close the sheet
  const handleDelete = () => {
    if (!busy) {
      onDelete?.();
    }
  };

  // Focus in the name on open, Tab kept inside, Escape closes, focus back to the opener on close
  useModalFocus({ isOpen: open && !paused, onClose: dismiss, containerRef: panelRef, initialFocusRef: inputRef });

  const handlePrimaryClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (blank || busy) {
      event.preventDefault();
    }
  };

  return createPortal(
    // Inert while it leaves, and while the delete confirmation is on top: one modal dialog at a time
    <div className={cn('fixed inset-0 z-40', !open && 'pointer-events-none')} inert={!open || paused}>
      <div
        aria-hidden="true"
        data-testid="category-sheet-backdrop"
        className={cn('absolute inset-0 bg-backdrop', open ? 'animate-backdrop-in' : 'animate-backdrop-out', busy && 'cursor-wait')}
        onClick={dismiss}
      />
      <div
        // useModalFocus pauses a dialog still in the document (beneath a confirmation). Leaving, the sheet
        // stays in it for its exit, yet is closed: without the ref, the focus goes back to the opener at once
        ref={open ? panelRef : undefined}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'absolute inset-x-0 bottom-0 flex flex-col gap-4 px-[18px] pt-[9px] pb-[18px] rounded-t-3xl bg-card shadow-2xl focus:outline-none',
          open ? 'animate-category-sheet-in' : 'animate-category-sheet-out'
        )}
      >
        {/* Handle: decoration only */}
        <span aria-hidden="true" className="mx-auto h-[5px] w-10 flex-none rounded-full bg-current text-faint" />

        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            data-testid="category-sheet-preview"
            className={cn('grid size-[52px] flex-none place-items-center rounded-2xl text-lg font-extrabold shadow-md transition-colors duration-300', categoryColorForcedColors(previewColor))}
            style={{ backgroundColor: previewColor, color: color ? swatchTextColor(color) : NO_CATEGORY_COLOR_TEXT }}
          >
            {initialOf(name)}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="text-lg font-extrabold leading-tight tracking-tight text-primary">{title}</h2>
            <p className="text-xs text-tertiary">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close"
            title="Close (Esc)"
            aria-disabled={busy ? true : undefined}
            className={cn(
              'grid size-[34px] flex-none place-items-center rounded-full border border-default bg-card text-secondary transition-colors focus-interactive',
              busy ? 'cursor-wait' : 'hover:bg-muted active:scale-90'
            )}
          >
            {CloseIcon}
          </button>
        </div>

        <form action={submitAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <input
              ref={inputRef}
              name="name"
              value={name}
              onChange={(event) => { onNameChange(event.target.value); }}
              // The create, save or deletion that runs holds the draft: an edit now would show, then be lost
              readOnly={busy}
              aria-label="Category name"
              placeholder="Category name"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={shownRefusal ? true : undefined}
              aria-describedby={shownRefusal ? errorId : undefined}
              className={cn(
                'h-12 w-full rounded-xl border bg-subtle px-4 text-[15px] font-semibold text-primary placeholder:text-tertiary placeholder:font-normal focus-input',
                shownRefusal ? 'border-error' : 'border-input'
              )}
            />
            {/* Keyed on the count of refusals: a screen reader reads an alert out as it enters the page, not the
                same one left in place by a name refused again (My-Prompt-Manager-tsvu) */}
            {shownRefusal && (
              <p key={refusal?.count} id={errorId} role="alert" className="text-xs font-medium text-danger">
                {shownRefusal}
              </p>
            )}
          </div>

          <div className="grid grid-cols-6 justify-items-center gap-x-2 gap-y-3">
            {PRESET_COLORS.map(preset => {
              const selected = selectedPreset === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-label={preset.name}
                  aria-pressed={selected}
                  aria-disabled={busy ? true : undefined}
                  title={preset.name}
                  onClick={() => {
                    if (!busy) {
                      onColorChange(preset.value);
                    }
                  }}
                  // In forced colors a swatch keeps its color and draws its edge (CATEGORY_COLOR_FORCED_COLORS); its
                  // focus ring and its chosen ring, which it would keep in the app's colors, take system colors of
                  // their own: Highlight, and CanvasText past a gap in Canvas (My-Prompt-Manager-6iww)
                  className={cn(
                    'swatch-spring size-8 rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[5px] focus-visible:outline-accent forced-colors:focus-visible:outline-[Highlight] forced-colors:[--swatch-gap:Canvas] forced-colors:[--swatch-ring:CanvasText]',
                    CATEGORY_COLOR_FORCED_COLORS
                  )}
                  style={{
                    backgroundColor: preset.value,
                    transform: selected ? 'scale(1.12)' : 'none',
                    boxShadow: selected ? `0 0 0 2px var(--swatch-gap, var(--background-color-card)), 0 0 0 4px var(--swatch-ring, ${preset.value})` : 'none'
                  }}
                />
              );
            })}
          </div>

          {/* Busy, Delete, Cancel and Create/Save keep the keyboard at full strength, the busy cursor and no
              hover or press change (Loading State); the one pressed shows the spinner and its busy name. At
              320 px the row stays within the sheet's content box: Cancel is pushed right by its margin, not a
              spacer and its gap, and the busy button gives 4px a side of its padding to the spinner */}
          <div className="flex items-center gap-2">
            {isEdit && onDelete && (
              <button
                type="button"
                onClick={handleDelete}
                aria-disabled={busy ? true : undefined}
                className={cn(
                  'h-10 rounded-lg text-sm font-bold text-danger transition-colors focus-danger',
                  deletionBusy ? 'px-1' : 'px-2',
                  busy ? 'cursor-wait' : 'hover:bg-danger-subtle'
                )}
              >
                {deletionBusy ? busyLabel('Deleting...') : 'Delete'}
              </button>
            )}
            <button
              type="button"
              onClick={dismiss}
              aria-disabled={busy ? true : undefined}
              className={cn(
                'ms-auto h-11 px-[18px] rounded-full border border-strong bg-card text-sm font-bold text-secondary transition-colors focus-secondary',
                busy ? 'cursor-wait' : 'hover:bg-muted'
              )}
            >
              Cancel
            </button>
            <button
              type="submit"
              aria-disabled={blank || busy ? true : undefined}
              onClick={handlePrimaryClick}
              className={cn(
                'h-11 rounded-full text-sm font-bold transition-[background-color,color,box-shadow,scale] duration-200 focus-primary',
                submitting ? 'px-[18px]' : 'px-[22px]',
                // Unavailable while the name is blank, by its colors: an opacity would dim the focus ring it
                // keeps (DESIGN_GUIDELINES, Unavailable State). Busy, it keeps its full colors
                blank
                  ? 'bg-accent-unavailable text-on-accent-unavailable cursor-default'
                  : cn('bg-accent text-on-accent shadow-sm', busy ? 'cursor-wait' : 'hover:bg-accent-hover active:scale-95')
              )}
            >
              {submitting ? busyLabel(isEdit ? 'Saving...' : 'Creating...') : (isEdit ? 'Save' : 'Create')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

export default CategorySheet;
