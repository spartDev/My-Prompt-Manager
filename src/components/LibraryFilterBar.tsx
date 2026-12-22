import type { FC } from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { categoryColorOf } from '../constants/colors';
import { useRadioGroup } from '../hooks/useRadioGroup';
import { ALL_PROMPTS } from '../services/libraryFilter';
import { CHOSEN_FORCED_COLORS_MARK, categoryColorForcedColors } from '../theme/forcedColors';
import type { Category, LibraryFilter } from '../types';
import { keyboardOnAnElement } from '../utils/keyboard';

import { StarIcon, UsageIcon } from './icons/UIIcons';

export interface LibraryFilterBarProps {
  /** Categories that hold at least one Prompt, in the order of the Categories section */
  categories: Category[];
  activeFilter: LibraryFilter;
  onChange: (filter: LibraryFilter) => void;
  /** Move focus to the active pill (arriving from Review in Analytics), then call onFocusActiveDone */
  focusActive?: boolean;
  onFocusActiveDone?: () => void;
  /**
   * The id of the list the filter filters, the cards: when a change takes away the card whose control has
   * the keyboard, the active pill takes it, as when a pill of the row leaves with it
   */
  listId?: string;
}

interface FilterOption {
  key: string;
  label: string;
  filter: LibraryFilter;
  icon?: FC<{ className?: string }>;
  color?: string;
}

const FIXED_OPTIONS: FilterOption[] = [
  { key: 'all', label: 'All', filter: ALL_PROMPTS },
  { key: 'pinned', label: 'Pinned', filter: { kind: 'pinned' }, icon: StarIcon },
  { key: 'mostUsed', label: 'Most Used', filter: { kind: 'mostUsed' }, icon: UsageIcon }
];

/** Room kept beside a pill scrolled into view, so the edge fade does not cover it */
const FADE_WIDTH = 32;

/**
 * The active pill's mark in forced colors (My-Prompt-Manager-cyuo), which force its fill and border as
 * the others': the active Section tab's bar in Highlight under its label, in from each side by the pill's
 * padding (px-3), so it runs under its icon or dot and its label. Without it only the font weight
 * tells it apart there
 */
const ACTIVE_PILL_FORCED_COLORS_MARK = `${CHOSEN_FORCED_COLORS_MARK} forced-colors:after:inset-x-3`;

const filterKey = (filter: LibraryFilter): string =>
  filter.kind === 'category' ? `category:${filter.categoryId}` : filter.kind;

/** The name of a filter reached only from Tidy up in Analytics, shown while it is active */
export const reviewFilterLabel = (filter: LibraryFilter): string | null =>
  filter.kind === 'neverUsed' ? 'Never used' : filter.kind === 'duplicates' ? 'Possible duplicates' : null;

/**
 * The Library filter as a row of pills that scrolls sideways: All, Pinned, Most Used,
 * then one pill per Category. A WAI-ARIA radio group (useRadioGroup). While a filter reached from
 * Analytics is active (Never used, Possible duplicates), its pill follows All, with a button that
 * returns to All; it is gone once another filter is chosen. It is never disabled, nor dimmed, while
 * the Library is read or written: a pill can hold the keyboard meanwhile, and a press only changes the
 * filter, which no read or write uses (My-Prompt-Manager-xhtx).
 */
const LibraryFilterBar: FC<LibraryFilterBarProps> = ({
  categories,
  activeFilter,
  onChange,
  focusActive = false,
  onFocusActiveDone,
  listId
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const rowId = useId();
  const [fades, setFades] = useState({ start: false, end: false });

  const reviewLabel = reviewFilterLabel(activeFilter);
  const options: FilterOption[] = [
    FIXED_OPTIONS[0],
    ...(reviewLabel ? [{ key: filterKey(activeFilter), label: reviewLabel, filter: activeFilter }] : []),
    ...FIXED_OPTIONS.slice(1),
    ...categories.map(category => ({
      key: `category:${category.id}`,
      label: category.name,
      filter: { kind: 'category', categoryId: category.id } as const,
      // Grey for a Category with no color (My-Prompt-Manager-pvb5)
      color: categoryColorOf(category.color)
    }))
  ];
  const activeKey = filterKey(activeFilter);

  const updateFades = useCallback(() => {
    const row = rowRef.current;
    if (!row) { return; }
    const maxScroll = row.scrollWidth - row.clientWidth;
    const start = row.scrollLeft > 1;
    const end = row.scrollLeft < maxScroll - 1;
    setFades(prev => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  // Mouse wheels only scroll vertically: turn that into sideways scrolling while the row overflows
  useEffect(() => {
    const row = rowRef.current;
    if (!row) { return; }
    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) { return; }
      const maxScroll = row.scrollWidth - row.clientWidth;
      const next = Math.min(maxScroll, Math.max(0, row.scrollLeft + event.deltaY));
      if (maxScroll <= 0 || next === row.scrollLeft) { return; }
      event.preventDefault();
      row.scrollLeft = next;
      updateFades();
    };
    row.addEventListener('wheel', handleWheel, { passive: false });
    return () => { row.removeEventListener('wheel', handleWheel); };
  }, [updateFades]);

  // Re-measure the fades after every render (pills come and go) and when the row is resized
  useEffect(updateFades);
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') { return; }
    const observer = new ResizeObserver(updateFades);
    observer.observe(row);
    return () => { observer.disconnect(); };
  }, [updateFades]);

  const activeIndex = options.findIndex(option => option.key === activeKey);
  const { getRadioProps, radios: pills } = useRadioGroup({
    options,
    selectedIndex: activeIndex,
    onSelect: (option) => { onChange(option.filter); }
  });

  // A pill or the x with the keyboard can leave with a change of the filter: the x with the review
  // filter it clears, a Category's pill once a read that lands while the pill has the keyboard leaves its
  // Category with no Prompt, as the Undo of a deleted Category's, which takes its Prompts back out of the
  // Default Category (My-Prompt-Manager-y1k1). The active pill then takes the keyboard, All once the
  // filter is back on it, in the commit that removes the one that had it, so it is never on the document
  // (My-Prompt-Manager-xhtx). So does a card's control with the keyboard that leaves the list the filter
  // filters (listId) with its card: a read that lands takes the card out of the active filter, as the Undo
  // of a deleted Category's, the Library on Uncategorized, after the editor's way back gave the card's Edit
  // the keyboard (My-Prompt-Manager-21d9); the active pill is where that way back goes when the card has
  // already left (My-Prompt-Manager-dfai). Whether the keyboard is in the row or the list is read while
  // rendering, before the commit removes anything, through their ids as a ref is not read while rendering;
  // with the keyboard elsewhere, or on no element, nothing moves
  const keyboardInRowOrList = [rowId, listId].some(
    id => id !== undefined && (document.getElementById(id)?.contains(document.activeElement) ?? false)
  );
  useLayoutEffect(() => {
    if (keyboardInRowOrList && !keyboardOnAnElement() && activeIndex >= 0) {
      pills.current[activeIndex]?.focus();
    }
  });
  // In the commit that shows the pill, so the keyboard, which the control that had it lost as it left
  // (Error Loading Data's Try again, My-Prompt-Manager-ou48; Review, with Analytics), is never on the
  // document in between. Also while the Library is read: Review reads it again as it leaves, and a
  // disabled pill could not take the keyboard until the read had ended (My-Prompt-Manager-xhtx)
  useLayoutEffect(() => {
    if (focusActive && activeIndex >= 0) {
      pills.current[activeIndex]?.focus();
      onFocusActiveDone?.();
    }
  }, [focusActive, activeIndex, pills, onFocusActiveDone]);
  // The keyboard on the active pill follows the active filter when it changes with no press of the user's,
  // as a press or an arrow moves the keyboard to the pill it picks first. The last Prompt of the active
  // Category deleted from the editor takes the Category's pill away in the commit that closes the editor,
  // where the way back gives All the keyboard; a refused write brings the Prompt back with its
  // Notification, and the pill, back and active, takes the keyboard back from All (My-Prompt-Manager-dfai,
  // My-Prompt-Manager-y1k1). In the commit that changes the filter
  const activePillRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const before = activePillRef.current;
    const active = pills.current[activeIndex] ?? null;
    activePillRef.current = active;
    if (before !== null && before !== active && before === document.activeElement) {
      active?.focus();
    }
  });

  // Keep the active pill fully visible, clear of the edge fades
  useEffect(() => {
    const row = rowRef.current;
    const pill = pills.current[activeIndex];
    if (!row || !pill) { return; }
    const start = pill.offsetLeft - FADE_WIDTH;
    const end = pill.offsetLeft + pill.offsetWidth + FADE_WIDTH;
    if (start < row.scrollLeft) {
      row.scrollLeft = Math.max(0, start);
    } else if (end > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = end - row.clientWidth;
    }
    updateFades();
  }, [activeIndex, pills, updateFades]);

  return (
    <div className="relative -mx-6">
      <div
        ref={rowRef}
        id={rowId}
        role="radiogroup"
        aria-label="Library filter"
        onScroll={updateFades}
        className="relative flex gap-2 overflow-x-auto px-6 py-0.5 scrollbar-hidden"
      >
        {options.map((option, index) => {
          const isActive = option.key === activeKey;
          const Icon = option.icon;
          const isReview = reviewLabel !== null && option.key === activeKey;
          const pill = (
            <button
              key={isReview ? undefined : option.key}
              {...getRadioProps(index)}
              type="button"
              role="radio"
              aria-checked={isActive}
              title={option.filter.kind === 'category' ? option.label : undefined}
              data-testid={`library-filter-${option.key}`}
              className={`shrink-0 h-8 px-3 inline-flex items-center gap-1.5 rounded-full border text-sm whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                isActive
                  ? `bg-accent-selected border-accent text-accent-strong font-semibold ${ACTIVE_PILL_FORCED_COLORS_MARK}`
                  : 'bg-card border-default text-secondary font-medium hover:bg-muted'
              }`}
            >
              {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
              {option.color && (
                <span
                  data-testid="category-dot"
                  className={`w-2 h-2 rounded-full shrink-0 ${categoryColorForcedColors(option.color)}`}
                  style={{ backgroundColor: option.color }}
                  aria-hidden="true"
                />
              )}
              <span className="truncate max-w-[10rem]">{option.label}</span>
            </button>
          );
          if (!isReview) {
            return pill;
          }
          return (
            <span key={option.key} className="shrink-0 inline-flex items-center gap-1">
              {pill}
              <button
                type="button"
                onClick={() => { onChange(ALL_PROMPTS); }}
                aria-label={`Clear the ${option.label} filter`}
                data-testid="library-filter-clear-review"
                className="shrink-0 w-8 h-8 inline-flex items-center justify-center rounded-full border border-default bg-card text-secondary hover:bg-muted hover:text-primary transition-colors focus-interactive"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </span>
          );
        })}
      </div>
      {fades.start && (
        <div
          data-testid="library-filter-fade-start"
          className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-(--background-color-app) to-transparent"
          aria-hidden="true"
        />
      )}
      {fades.end && (
        <div
          data-testid="library-filter-fade-end"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-(--background-color-app) to-transparent"
          aria-hidden="true"
        />
      )}
    </div>
  );
};

export default LibraryFilterBar;
