import type { CSSProperties, FC, KeyboardEvent } from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { categoryColorOf, firstUnusedColorIndex, getCategoryChipColors, PRESET_COLORS } from '../../constants/colors';
import { useBusyButton } from '../../hooks/useBusyButton';
import { useRadioGroup } from '../../hooks/useRadioGroup';
import { CATEGORY_COLOR_FORCED_COLORS, categoryColorForcedColors } from '../../theme/forcedColors';
import type { Category } from '../../types';
import { cn } from '../../utils/cn';
import { ignoreHeldEnter, ignoreHeldEscape, keyboardOnAnElement } from '../../utils/keyboard';

export interface CategoryChipsProps {
  /** Visible label of the group, also its accessible name */
  label: string;
  categories: Category[];
  /** Name of the chosen Category */
  value: string;
  onChange: (name: string) => void;
  /** Creates a Category (through Admission) and resolves to it as stored; omit to hide "New category" */
  onCreateCategory?: (category: { name: string; color: string }) => Promise<Category>;
  /**
   * Told as the new Category row starts a create, with its outcome as the row shows it: the Category
   * chosen once it is created and the row closed, which is the Category created, or the chip the user
   * picked while it was created, their last choice (My-Prompt-Manager-n0fr); null once its refusal
   * shows with the idle Add, or as soon as these chips leave before the create ends (the editor's other
   * mode, a Share code cleared or no longer opening), since a row gone chooses no chip. The editor's
   * save waits for it, then writes that Category (My-Prompt-Manager-i5wa). Never rejects
   */
  onCreating?: (outcome: Promise<Category | null>) => void;
  /**
   * Busy while true (the editor's save runs), as the Loading State of docs/DESIGN_GUIDELINES.md says:
   * every chip and "New category" aria-disabled and at full strength, keeping the keyboard, with the
   * busy cursor and no hover or press change; a click or a key changes nothing. A new Category row
   * open before the save waits too: its name read-only, its buttons aria-disabled, Enter and Escape in
   * it doing nothing (My-Prompt-Manager-dhv0), so the row starts no Category during the save. A create
   * it started before the save is one the save waits for, through `onCreating`
   */
  locked?: boolean;
}

/**
 * Pale tint, colored text and border of a chosen chip, in both themes (the Category chip rule); grey for
 * a Category with no color (My-Prompt-Manager-pvb5). The border goes through a custom property, drawn by a
 * class: an inline border-color would beat the GrayText of src/popup.css on a busy chip in forced colors
 * (My-Prompt-Manager-9lfg)
 */
const chosenStyle = (color: string | undefined): CSSProperties => {
  const { light, dark } = getCategoryChipColors(color);
  return {
    '--chip-bg': light.background,
    '--chip-fg': light.text,
    '--chip-bg-dark': dark.background,
    '--chip-fg-dark': dark.text,
    '--chip-border': categoryColorOf(color)
  } as CSSProperties;
};

const CheckIcon: FC = () => (
  <svg className="w-3.5 h-3.5 shrink-0 animate-pop-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

const PlusIcon: FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg className={cn(className, 'shrink-0')} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/**
 * The Category of a Prompt, chosen among chips: a WAI-ARIA radio group (exactly one Category per
 * Prompt), followed by "New category", which creates one in place and chooses it, unless the user
 * picked a chip while it was created: their last choice wins (My-Prompt-Manager-n0fr).
 */
const CategoryChips: FC<CategoryChipsProps> = ({
  label,
  categories,
  value,
  onChange,
  onCreateCategory,
  onCreating,
  locked = false
}) => {
  const groupId = useId();
  const labelId = useId();
  const nameId = useId();
  const errorId = useId();

  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [colorIndex, setColorIndex] = useState(0);
  const [createError, setCreateError] = useState<string | null>(null);
  // Counts the blank names refused, so that each one puts a new alert in the page: a screen reader reads an
  // alert out as it enters it, not the same one left in place (My-Prompt-Manager-tsvu). A name the create
  // refuses needs no count: its error is cleared as the create starts
  const [blankRefusals, setBlankRefusals] = useState(0);
  // Add keeps the keyboard while the Category is created: the Loading State, a refusal held
  // RETRY_FAILURE_HOLD_MS from the press (useBusyButton), as the Category sheet's Create
  const { busy: creating, run: runCreate } = useBusyButton();
  // The row waits while its own create runs (My-Prompt-Manager-3c3i) and while the editor saves
  const rowWaits = locked || creating;

  // The chips stay live while the row creates its Category: the last chip the user picks meanwhile is
  // their last choice, which the Category created does not override (My-Prompt-Manager-n0fr)
  const pickedWhileCreating = useRef<Category | null>(null);
  const selectedIndex = categories.findIndex(category => category.name === value);
  const { getRadioProps, radios } = useRadioGroup({
    options: categories,
    selectedIndex,
    onSelect: (category) => {
      pickedWhileCreating.current = category;
      onChange(category.name);
    },
    locked
  });

  // A read of the Categories that takes away the chip with the keyboard, its Category deleted in another
  // window, as the editor's save reads them again (When the control with the keyboard leaves,
  // My-Prompt-Manager-s4jk): the chip chosen takes it, or, none chosen, the first, which has the tab stop,
  // in the commit that removes it. Read while rendering, before that commit; with the keyboard outside the
  // chips, it stays where it is
  const keyboardOnAChip = document.getElementById(groupId)?.contains(document.activeElement) ?? false;
  useLayoutEffect(() => {
    if (keyboardOnAChip && !keyboardOnAnElement()) {
      radios.current[Math.max(selectedIndex, 0)]?.focus();
    }
  });

  const newColor = PRESET_COLORS[colorIndex];

  // The row opens on request: its name takes the keyboard in the commit that shows the row, as New
  // category, which had it, leaves (When the control with the keyboard leaves, My-Prompt-Manager-vc2r)
  const nameRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (adding) { nameRef.current?.focus(); }
  }, [adding]);

  // The row that closes hands the keyboard it has on, in the commit that closes it (When the control
  // with the keyboard leaves): closed by its create, to the chip chosen, the Category created or the
  // chip picked meanwhile, once that chip shows (My-Prompt-Manager-3c3i, My-Prompt-Manager-n0fr); by
  // Cancel or Escape, to New category, back in its place (My-Prompt-Manager-vc2r). A keyboard the user
  // has moved out of the row since stays where it is
  const rowRef = useRef<HTMLDivElement>(null);
  const newCategoryRef = useRef<HTMLButtonElement>(null);
  const landOn = useRef<{ chip: string } | 'new category' | null>(null);
  useLayoutEffect(() => {
    const landing = landOn.current;
    if (landing === null || adding) { return; }
    let target: HTMLElement | null | undefined = newCategoryRef.current;
    if (landing !== 'new category') {
      const index = categories.findIndex(category => category.name === landing.chip);
      if (index < 0) { return; }
      target = radios.current[index];
    }
    landOn.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected) {
      target?.focus();
    }
  });

  // The chips leaving with a create under way: it will choose no chip, and the editor hears so at once,
  // so no save waits for a create no row shows
  const leaveCreate = useRef<() => void>(() => undefined);
  useEffect(() => () => { leaveCreate.current(); }, []);

  const openAdd = () => {
    // Held, the Enter would submit the row from its name, still blank (My-Prompt-Manager-2vqm)
    ignoreHeldEnter();
    setColorIndex(firstUnusedColorIndex(categories));
    setNewName('');
    setCreateError(null);
    setAdding(true);
  };

  // Cancel and Escape: the keyboard the row has goes to New category
  const closeAdd = () => {
    if (rowRef.current?.contains(document.activeElement)) { landOn.current = 'new category'; }
    setAdding(false);
    setCreateError(null);
  };

  const submitNew = () => {
    // An Enter held asks once: a refusal, of a blank name at once or of the create 300 ms after the press,
    // leaves the row live under the key, and each repeat would ask again, each refusal read out again
    // (My-Prompt-Manager-2vqm). Here, as the key goes down, not as the refusal comes: an Enter the user has
    // pressed in the Content since keeps its line breaks
    ignoreHeldEnter();
    if (!onCreateCategory || rowWaits) { return; }
    if (!newName.trim()) {
      setCreateError('Category name is required');
      setBlankRefusals(count => count + 1);
      return;
    }
    setCreateError(null);
    void runCreate(async () => {
      pickedWhileCreating.current = null;
      let tell: (outcome: Category | null) => void = () => undefined;
      onCreating?.(new Promise<Category | null>((resolve) => { tell = resolve; }));
      let gone = false;
      leaveCreate.current = () => {
        gone = true;
        tell(null);
      };
      try {
        const created = await onCreateCategory({ name: newName, color: newColor.value });
        if (gone) { return undefined; }
        // The user's last choice: a chip picked while the Category was created, else the Category created
        const chosen = pickedWhileCreating.current ?? created;
        if (rowRef.current?.contains(document.activeElement)) { landOn.current = { chip: chosen.name }; }
        if (chosen === created) { onChange(created.name); }
        setAdding(false);
        setNewName('');
        tell(chosen);
        return undefined;
      } catch (err) {
        const reason = (err as Error).message || 'Failed to create category';
        return () => {
          setCreateError(reason);
          tell(null);
        };
      }
    });
  };

  // The new Category row keeps Escape to itself: in its name or on any of its buttons, Escape closes the
  // row instead of leaving the editor (My-Prompt-Manager-oaa2). While the row waits (its create runs, or
  // the editor saves), it does nothing: the row stays, the keyboard where it was. A held Escape's
  // repeats do nothing until it is let go, so they do not reach the editor's Escape from the control the
  // keyboard goes to: "New category", or the chip chosen as the create ends
  const handleEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') { return; }
    event.preventDefault();
    event.stopPropagation();
    ignoreHeldEscape();
    if (!rowWaits) { closeAdd(); }
  };
  // Enter in the name adds the Category instead of saving the Prompt; while the row waits, it does nothing
  const handleNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitNew();
    } else {
      handleEscape(event);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-xs font-bold text-secondary">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        <div id={groupId} role="radiogroup" aria-labelledby={labelId} aria-disabled={locked ? true : undefined} className="contents">
          {categories.map((category, index) => {
            const checked = index === selectedIndex;
            const dotColor = categoryColorOf(category.color);
            return (
              <button
                key={category.id}
                {...getRadioProps(index)}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-disabled={locked ? true : undefined}
                title={category.name}
                style={checked ? chosenStyle(category.color) : undefined}
                className={cn(
                  'h-8 max-w-full px-3 inline-flex items-center gap-1.5 rounded-full border-[1.5px] text-sm font-semibold transition-chip focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                  checked
                    ? 'border-[color:var(--chip-border)] bg-[var(--chip-bg)] text-[var(--chip-fg)] dark:bg-[var(--chip-bg-dark)] dark:text-[var(--chip-fg-dark)]'
                    : 'bg-card border-default text-secondary',
                  locked ? 'cursor-wait' : cn('active:scale-92', !checked && 'hover:bg-muted')
                )}
              >
                {checked ? (
                  <CheckIcon />
                ) : (
                  <span className={cn('w-2 h-2 rounded-full shrink-0', categoryColorForcedColors(dotColor))} style={{ backgroundColor: dotColor }} aria-hidden="true" />
                )}
                <span className="truncate max-w-[10rem]">{category.name}</span>
              </button>
            );
          })}
        </div>

        {onCreateCategory && !adding && (
          <button
            ref={newCategoryRef}
            type="button"
            onClick={() => { if (!locked) { openAdd(); } }}
            aria-disabled={locked ? true : undefined}
            className={cn(
              'h-8 px-3 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-accent text-sm font-semibold text-accent transition-chip focus-interactive',
              locked ? 'cursor-wait' : 'hover:bg-accent-subtle active:scale-92'
            )}
          >
            <PlusIcon />
            New category
          </button>
        )}
      </div>

      {onCreateCategory && adding && (
        // Escape here closes the row, not the editor. The row pops in from the top left, where its button was
        <div className="flex flex-col gap-1 origin-top-left animate-pop-check" data-keeps-escape>
          {/* In forced colors the row draws the focus of its name, an outline in Highlight, as the Library search's pill does */}
          <div ref={rowRef} className="flex items-center gap-2 p-1.5 rounded-2xl border-[1.5px] border-accent bg-card forced-colors:has-[input:focus]:outline-2 forced-colors:has-[input:focus]:outline-[Highlight]">
            <button
              type="button"
              onClick={() => { if (!rowWaits) { setColorIndex(index => (index + 1) % PRESET_COLORS.length); } }}
              onKeyDown={handleEscape}
              aria-disabled={rowWaits ? true : undefined}
              title="Change color"
              aria-label={`Change color, now ${newColor.name}`}
              className={cn(
                'w-8 h-8 shrink-0 grid place-items-center rounded-full focus-interactive',
                rowWaits ? 'cursor-wait' : 'hover:bg-muted'
              )}
            >
              <span className={cn('w-4 h-4 rounded-full', CATEGORY_COLOR_FORCED_COLORS)} style={{ backgroundColor: newColor.value }} aria-hidden="true" />
            </button>
            <label htmlFor={nameId} className="sr-only">New category name</label>
            <input
              id={nameId}
              type="text"
              value={newName}
              onChange={(event) => { setNewName(event.target.value); setCreateError(null); }}
              onKeyDown={handleNameKeyDown}
              placeholder="Category name"
              // Read-only while the row waits, as the editor's title and text are while it saves: the
              // name stays as typed, and keeps the keyboard
              readOnly={rowWaits}
              aria-invalid={createError !== null}
              aria-describedby={createError !== null ? errorId : undefined}
              ref={nameRef}
              className="flex-1 min-w-0 h-8 bg-transparent border-0 outline-none text-sm font-semibold text-primary placeholder:text-tertiary"
            />
            <button
              type="button"
              onClick={submitNew}
              onKeyDown={handleEscape}
              aria-disabled={rowWaits ? true : undefined}
              className={cn(
                'h-8 shrink-0 inline-flex items-center gap-1.5 rounded-full bg-accent text-on-accent text-sm font-bold transition-colors focus-primary',
                // Busy, it gives 4px a side of its padding to the spinner, as the editor's Save does
                creating ? 'px-2' : 'px-3',
                rowWaits ? 'cursor-wait' : 'hover:bg-accent-hover'
              )}
            >
              {/* The spinner of the Loading State, in the label's color and not read out */}
              {creating && (
                <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
              )}
              {creating ? 'Adding…' : 'Add'}
            </button>
            <button
              type="button"
              onClick={() => { if (!rowWaits) { closeAdd(); } }}
              onKeyDown={handleEscape}
              aria-disabled={rowWaits ? true : undefined}
              aria-label="Cancel new category"
              aria-keyshortcuts="Escape"
              title="Cancel"
              className={cn(
                'w-8 h-8 shrink-0 grid place-items-center rounded-full text-tertiary focus-interactive',
                rowWaits ? 'cursor-wait' : 'hover:bg-muted'
              )}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          {createError !== null && (
            <p key={blankRefusals} id={errorId} role="alert" className="text-xs font-medium text-danger">{createError}</p>
          )}
        </div>
      )}
    </div>
  );
};

export default CategoryChips;
