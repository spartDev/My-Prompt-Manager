import type { AnimationEvent, FC } from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_SETTINGS } from '../constants';
import { useKeyboardInViewOnMove } from '../hooks/useKeyboardInViewOnMove';
import {
  ALL_PROMPTS,
  applyLibraryFilter,
  getFilterableCategories,
  resolveLibraryFilter
} from '../services/libraryFilter';
import { StorageManager } from '../services/storage';
import { LIST_RISE_KEYFRAMES, MOTION } from '../theme/motion';
import type { Prompt, Settings, SortOrder } from '../types';
import type { LibraryViewProps } from '../types/components';
import { Logger, toError } from '../utils';
import { cn } from '../utils/cn';
import { isLibraryEmpty } from '../utils/emptyStates';
import { keyboardOnAnElement } from '../utils/keyboard';
import { listKeys } from '../utils/listKeys';

import LibraryEmpty from './emptyStates/LibraryEmpty';
import { CheckIcon, StarIcon, UsageIcon } from './icons/UIIcons';
import LibraryFilterBar, { reviewFilterLabel } from './LibraryFilterBar';
import NewPromptButton from './NewPromptButton';
import PromptCard from './PromptCard';
import SearchBar from './SearchBar';
import SearchEmptyState from './SearchEmptyState';
import ViewHeader from './ViewHeader';

/** The ends of the cards' rise since the list changed, the latest first: each card's key, and the ends before it */
type RiseEnds = { readonly key: string; readonly earlier: RiseEnds } | null;

const LibraryView: FC<LibraryViewProps> = ({
  prompts,
  categories,
  searchWithDebounce,
  libraryFilter,
  onAddNew,
  onImportBackup,
  onCreateFromSearch,
  focusSearch,
  onSearchFocused,
  onEditPrompt,
  onTogglePin,
  onCopyPrompt,
  showToast,
  onLibraryFilterChange,
  focusLibraryFilter,
  onLibraryFilterFocused,
  focusFirstPrompt,
  onFirstPromptFocused,
  loading,
  context = 'popup',
  notification
}) => {
  const { query, debouncedQuery, filteredPrompts, isSearching } = searchWithDebounce;
  const [sortOrder, setSortOrder] = useState<SortOrder>(DEFAULT_SETTINGS.sortOrder);
  // "Show all prompts" leaves with its empty state, so focus goes to the All pill
  const [focusAll, setFocusAll] = useState(false);
  const handleFilterFocused = useCallback(() => {
    setFocusAll(false);
    onLibraryFilterFocused?.();
  }, [onLibraryFilterFocused]);

  // The loading state shows only while a read or write runs and the Library has no Prompt to show: before
  // its first read lands, while an empty Library is read again, and while the deletion of its last Prompt
  // is written. A read or write of a Library that has Prompts runs behind its cards, which stay mounted, the
  // same elements, until what it brings shows in the commit it lands in: a card's control keeps the
  // keyboard while it runs, and the editor's opener noted on a card is still there as the editor closes
  // (My-Prompt-Manager-21d9). What it brings can take a card out of the list, its control with the keyboard
  // with it: the active Library filter's pill then takes the keyboard (LibraryFilterBar's listId). No
  // Category at all is the Categories not read yet, as a read always gives the Default Category
  // (isCategoriesEmpty): the first cards wait for their Categories, and their pills
  const loadingShown = loading && (prompts.length === 0 || categories.length === 0);
  const cardsId = useId();

  // With no Prompt there is nothing to search, filter or list: the empty state takes the whole Section.
  // Not while a read or write runs: what it brings decides
  const libraryEmpty = !loading && isLibraryEmpty(prompts);

  // The search and the Library filter go out of sight with the last Prompt, so they go back to
  // nothing and All: the next Prompt must not be hidden by a search or a filter nobody can see
  const { clearSearch } = searchWithDebounce;
  useEffect(() => {
    if (!libraryEmpty) { return; }
    if (query !== '') { clearSearch(); }
    if (libraryFilter.kind !== 'all') { onLibraryFilterChange(ALL_PROMPTS); }
  }, [libraryEmpty, query, clearSearch, libraryFilter, onLibraryFilterChange]);

  // The Library filter takes the keyboard when the Prompt that had it is gone. With the last Prompt
  // there is no filter left: the main action of the empty state takes it instead. In the commit that
  // shows it, as the Library filter's pill, so the keyboard is never on the document in between
  const writeFirstRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (libraryEmpty && focusLibraryFilter) {
      writeFirstRef.current?.focus();
      onLibraryFilterFocused?.();
    }
  }, [libraryEmpty, focusLibraryFilter, onLibraryFilterFocused]);

  // The search, New and the Library filter leave with the last Prompt. When the Library is found empty
  // while a control has the keyboard (the review filter's pill, which takes it while Review's read runs,
  // that read finding every Prompt deleted from another surface), the main action of the empty state
  // takes it, in the commit that shows it, if the control has left (My-Prompt-Manager-xhtx). Read while
  // rendering the change, before its commit removes that control, as App reads it for Error Loading
  // Data. With the keyboard on no element, as at an opening, it stays there
  const [emptyShown, setEmptyShown] = useState(libraryEmpty);
  const [writeFirstTakesKeyboard, setWriteFirstTakesKeyboard] = useState(false);
  if (libraryEmpty !== emptyShown) {
    setEmptyShown(libraryEmpty);
    setWriteFirstTakesKeyboard(libraryEmpty && keyboardOnAnElement());
  }
  useLayoutEffect(() => {
    if (writeFirstTakesKeyboard && !keyboardOnAnElement()) {
      writeFirstRef.current?.focus();
    }
  }, [writeFirstTakesKeyboard]);

  // The search shortcut moves the keyboard into the field, also when it has just brought the Library
  // back, then in the commit that shows the field, the control that had it being gone with its Section
  // (My-Prompt-Manager-brkf). An empty Library has no field: the shortcut then only brings the Library back
  const searchRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (focusSearch) { searchRef.current?.focus(); }
  }, [focusSearch]);
  // And again in a passive effect: the search tile of What's new closes its sheet in that same commit, and a
  // sheet gives the keyboard back to what had it before (useModalFocus) after the layout effects
  useEffect(() => {
    if (focusSearch) {
      searchRef.current?.focus();
      onSearchFocused?.();
    }
  }, [focusSearch, onSearchFocused]);

  // After the Welcome's exit with Packs, the keyboard goes to the first card's Copy as the cards are
  // listed, so one Enter copies that Prompt; its name says which. Only when the keyboard is on no
  // element: one the user has already reached keeps it. Asked once, whatever happens. In the commit
  // that lists the cards, so the keyboard is never on the document in between. With no card to list
  // (every Prompt deleted from another surface before Try again read the Library again), the main
  // action of the empty Library takes it, as when the last Prompt is deleted
  const firstCopyRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!focusFirstPrompt || loading) { return; }
    const active = document.activeElement;
    if (active === null || active === document.body) {
      (firstCopyRef.current ?? writeFirstRef.current)?.focus();
    }
    onFirstPromptFocused?.();
  }, [focusFirstPrompt, loading, onFirstPromptFocused]);

  // The sort is chosen in Settings. Read it once, then follow every later save: a save can
  // land after this view has mounted (or come from the other context)
  useEffect(() => {
    let savedSinceMount = false;
    const handleStorageChange = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
      if (areaName === 'local' && 'settings' in changes) {
        const newSettings = changes.settings.newValue as Partial<Settings> | undefined;
        if (newSettings?.sortOrder) {
          savedSinceMount = true;
          setSortOrder(newSettings.sortOrder);
        }
      }
    };
    // chrome.storage.onChanged may not be available in all contexts (see useTheme)
    const onChangedApi = typeof chrome !== 'undefined' ? chrome.storage.onChanged : undefined;
    onChangedApi?.addListener(handleStorageChange);

    const loadSortOrder = async () => {
      try {
        const settings = await StorageManager.getInstance().getSettings();
        // A save seen meanwhile is newer than this first read
        if (!savedSinceMount) {
          setSortOrder(settings.sortOrder);
        }
      } catch (error) {
        Logger.error('Failed to load sort settings', toError(error), { component: 'LibraryView' });
      }
    };
    void loadSortOrder();

    return () => { onChangedApi?.removeListener(handleStorageChange); };
  }, []);

  // Pills are offered from the whole Library, so a search never hides one
  const filterableCategories = useMemo(
    () => getFilterableCategories(categories, prompts),
    [categories, prompts]
  );
  const activeFilter = useMemo(
    () => resolveLibraryFilter(libraryFilter, filterableCategories),
    [libraryFilter, filterableCategories]
  );

  // Return to All once the chosen Category is gone or holds no Prompt
  useEffect(() => {
    if (!loading && activeFilter !== libraryFilter) {
      onLibraryFilterChange(ALL_PROMPTS);
    }
  }, [loading, activeFilter, libraryFilter, onLibraryFilterChange]);

  // A search looks only inside the active Library filter
  const finalFilteredPrompts = useMemo(
    () => applyLibraryFilter(filteredPrompts, activeFilter, categories, sortOrder, prompts),
    [filteredPrompts, activeFilter, categories, sortOrder, prompts]
  );

  // One key to each card, even where two Prompts share a stored id, as while storage refuses the read's new one,
  // ranked in the Library's stored order, not the order listed: the twin the read leaves its id to, the first
  // stored, keeps its key as the other takes a new id, so its card stays the element it was, and the card that had
  // the keyboard never becomes another Prompt's. The Prompts listed are the Library's own objects; should one not
  // be, the keys are ranked in the order listed, still one to each card
  const storedKeys = useMemo(() => {
    const keys = listKeys(prompts.map(prompt => prompt.id));
    return new Map(prompts.map((prompt, at) => [prompt, keys[at]]));
  }, [prompts]);
  const cardKeys = useMemo(() => {
    const keys = finalFilteredPrompts.map(prompt => storedKeys.get(prompt));
    return keys.every((key): key is string => key !== undefined) && new Set(keys).size === keys.length
      ? keys
      : listKeys(finalFilteredPrompts.map(prompt => prompt.id));
  }, [finalFilteredPrompts, storedKeys]);

  const activeFilterLabel = activeFilter.kind === 'category'
    ? categories.find(category => category.id === activeFilter.categoryId)?.name ?? ''
    : reviewFilterLabel(activeFilter) ?? (activeFilter.kind === 'pinned' ? 'Pinned' : 'Most Used');
  const searchedFor = debouncedQuery.trim();
  const isSearchActive = searchedFor !== '';
  const resultCount = finalFilteredPrompts.length;
  const resultsLabel = resultCount === 0 ? 'No results' : `${String(resultCount)} result${resultCount !== 1 ? 's' : ''}`;

  // The cards rise again when the Library filter or the Prompts listed change, not at a keystroke
  // that lists the same ones, nor when a pin only reorders cards that have risen. Each card wears the rise
  // only until its own rise ends: Chrome starts a CSS animation over on a node moved in the document, and
  // React moves the cards' nodes at a reorder, so a card a pin moved faded out and rose again
  // (My-Prompt-Manager-gdfa). A card React moves while its own rise still runs, up to its delay and
  // MOTION.listRise after the change, still starts it over (My-Prompt-Manager-fbl4; keeping its clock is
  // My-Prompt-Manager-pvre). Each card keeps the delay of its place at the change (`order`): a delay changed
  // under a running rise moves it on or back at once
  const listedKey = [
    activeFilter.kind,
    activeFilter.kind === 'category' ? activeFilter.categoryId : '',
    ...finalFilteredPrompts.map(prompt => prompt.id).sort()
  ].join('|');
  const [rise, setRise] = useState(() => ({ listed: listedKey, again: false, order: cardKeys, ends: null as RiseEnds }));
  if (rise.listed !== listedKey) {
    setRise({ listed: listedKey, again: !rise.again, order: cardKeys, ends: null });
  }
  const riseClass = rise.again ? 'animate-list-rise-again' : 'animate-list-rise';
  const riseKeyframes = rise.again ? LIST_RISE_KEYFRAMES.again : LIST_RISE_KEYFRAMES.first;
  const risePlaces = useMemo(() => new Map(rise.order.map((key, place) => [key, place])), [rise.order]);
  // The cards whose rise has ended, built at a render that brings new ends: once for a whole batch of them
  const risen = useMemo(() => {
    const keys = new Set<string>();
    for (let end = rise.ends; end !== null; end = end.earlier) { keys.add(end.key); }
    return keys;
  }, [rise.ends]);
  // A card's rise ends with its own end: not with an animation of its content, nor with a rise of an
  // earlier list, whose keyframes were the other twin's. An end puts the card's key before the ends so far
  // and copies none of them: a copy of the cards risen at each end cost work quadratic in the cards, most of
  // them ending in one batch, every card from the ninth at once (133 ms at the 5,000 Prompts a Library holds;
  // Copilot on PR #886)
  const handleRiseEnd = (key: string, event: AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.animationName !== riseKeyframes) { return; }
    const { listed } = rise;
    setRise(current => (current.listed !== listed ? current : { ...current, ends: { key, earlier: current.ends } }));
  };

  // A change that moves a card within the list, as a pin under All, can leave its control with the
  // keyboard out of view: when that control matches :focus-visible, the list scrolls to the card, with the
  // list's own spacing around it (its scroll margin), smoothly but at once under reduced motion. Not for a
  // control a click gave the keyboard to, which does not match it though its ring shows, nor while its ring
  // stays in view (My-Prompt-Manager-5pz8)
  const scrollerRef = useRef<HTMLElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const listedIds = useMemo(() => finalFilteredPrompts.map(prompt => prompt.id), [finalFilteredPrompts]);
  useKeyboardInViewOnMove(cardsRef, scrollerRef, listedIds);

  const totalLabel = `${String(prompts.length)} prompt${prompts.length !== 1 ? 's' : ''}`;
  const countLabel = finalFilteredPrompts.length === prompts.length
    ? totalLabel
    : `${String(finalFilteredPrompts.length)} of ${totalLabel}`;

  return (
    <div className="h-full flex flex-col bg-app">
      {/* Header with Search and Filter */}
      <ViewHeader
        icon="logo"
        title="My Prompt Manager"
        // The count of the cards shown, which stay while a read runs
        subtitle={loadingShown ? undefined : countLabel}
        // While a search runs, the number of results is the one announcement (the status below)
        subtitleLive={!isSearchActive}
        context={context}
        notification={notification}
      >
        <ViewHeader.Actions>
          {context === 'sidepanel' && (
            <ViewHeader.CloseButton onClick={() => { window.close(); }} context="sidepanel" />
          )}
        </ViewHeader.Actions>
        {/* Search and Filter */}
        {!libraryEmpty && (
        <div className="space-y-4 pb-6">
          {/* The header pads its content by 24px; the row keeps 16px on each side. New ends it: an
              empty Library, which has no search, offers its own way to write the first Prompt. The
              search landmark holds the field alone: New creates, and the Library filter is a group
              with a name of its own */}
          <div className="-mx-2 flex items-center gap-2">
            <div className="flex-1 min-w-0" role="search" aria-label="Search prompts">
              <SearchBar
                value={query}
                onChange={searchWithDebounce.setQuery}
                onClear={searchWithDebounce.clearSearch}
                inputRef={searchRef}
              />
            </div>
            <NewPromptButton onClick={onAddNew} disabled={loading} />
          </div>

          <LibraryFilterBar
            categories={filterableCategories}
            activeFilter={activeFilter}
            onChange={onLibraryFilterChange}
            focusActive={focusLibraryFilter === true || focusAll}
            onFocusActiveDone={handleFilterFocused}
            listId={cardsId}
          />
        </div>
        )}
      </ViewHeader>

      {/* Content. No scroll anchoring: at a change that moves a card, Chrome's anchoring shifted the list
          to keep a moved card in place, scrolling it after a click or with the Pin in view, before
          useKeyboardInViewOnMove could tell (My-Prompt-Manager-5pz8) */}
      <main ref={scrollerRef} className="flex-1 overflow-auto custom-scrollbar [overflow-anchor:none]" data-scroll-container aria-label="My Prompt Manager content">
        {/* The one announcement of a search: the number found. It is in the document before any search,
            empty, since a screen reader says what changes in a status it already knows */}
        {!loadingShown && (
          <p role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="search-status">
            {isSearchActive ? resultsLabel : ''}
          </p>
        )}
        {loadingShown ? (
          <div className="flex flex-col items-center justify-center h-full space-y-4" role="status" aria-live="polite">
            <div className="w-8 h-8 border-4 border-current/30 border-t-current text-accent rounded-full animate-spin" aria-hidden="true"></div>
            <div className="text-secondary font-medium">Loading your prompts...</div>
          </div>
        ) : libraryEmpty ? (
          <LibraryEmpty onWriteFirstPrompt={onAddNew} onImportBackup={onImportBackup} primaryButtonRef={writeFirstRef} />
        ) : resultCount === 0 && !isSearchActive ? (
          <div className="flex items-center justify-center h-full">
            {!isSearchActive && activeFilter.kind === 'pinned' ? (
              <div className="max-w-sm mx-auto text-center px-6" role="region" aria-label="No pinned prompts">
                <div className="w-14 h-14 bg-accent-subtle rounded-full flex items-center justify-center mx-auto mb-3" aria-hidden="true">
                  <StarIcon className="w-7 h-7 text-accent" />
                </div>
                <h2 className="text-base font-semibold text-primary mb-1">No pinned prompts yet</h2>
                <p className="text-secondary text-sm">Pin a prompt with its star to keep it here.</p>
              </div>
            ) : !isSearchActive && reviewFilterLabel(activeFilter) ? (
              <div className="max-w-sm mx-auto text-center px-6" role="region" aria-label={`No ${activeFilterLabel} prompts`}>
                <div className="w-14 h-14 bg-accent-subtle rounded-full flex items-center justify-center mx-auto mb-3" aria-hidden="true">
                  <CheckIcon className="w-7 h-7 text-accent" />
                </div>
                <h2 className="text-base font-semibold text-primary mb-1">Nothing left in {activeFilterLabel}</h2>
                <p className="text-secondary text-sm mb-4">Every Prompt here has been tidied up.</p>
                <button
                  type="button"
                  onClick={() => {
                    setFocusAll(true);
                    onLibraryFilterChange(ALL_PROMPTS);
                  }}
                  className="px-4 py-2 text-sm font-semibold text-accent bg-accent-subtle border border-accent rounded-lg hover:bg-accent-selected transition-colors focus-interactive"
                >
                  Show all prompts
                </button>
              </div>
            ) : !isSearchActive && activeFilter.kind === 'mostUsed' ? (
              <div className="max-w-sm mx-auto text-center px-6" role="region" aria-label="No used prompts">
                <div className="w-14 h-14 bg-accent-subtle rounded-full flex items-center justify-center mx-auto mb-3" aria-hidden="true">
                  <UsageIcon className="w-7 h-7 text-accent" />
                </div>
                <h2 className="text-base font-semibold text-primary mb-1">No prompts used yet</h2>
                <p className="text-secondary text-sm">Prompts you insert into an AI chat appear here, most used first.</p>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {isSearchActive && (
              <div className="flex items-baseline justify-between gap-3 px-[18px] pt-4 pb-2" data-testid="list-header">
                <h2 className="min-w-0 truncate text-[13px] font-bold text-secondary">
                  {activeFilter.kind === 'all' ? 'Results' : activeFilterLabel}
                </h2>
                {/* Said, with its unit, by the status above */}
                <span className="flex-none text-xs text-tertiary" aria-hidden="true">{String(resultCount)}</span>
              </div>
            )}
            {resultCount === 0 ? (
              <div className="px-4 pb-3">
                <SearchEmptyState
                  query={searchedFor}
                  // The field already shows another search, not looked up yet: this one is no longer the one to create
                  createDisabled={isSearching}
                  onCreate={() => {
                    onCreateFromSearch(searchedFor, activeFilter.kind === 'category' ? activeFilterLabel : undefined);
                  }}
                  filterLabel={activeFilter.kind === 'all' ? undefined : activeFilterLabel}
                  onSearchAll={activeFilter.kind === 'all' ? undefined : () => {
                    // The button leaves with the filter: the keyboard goes to the All pill
                    setFocusAll(true);
                    onLibraryFilterChange(ALL_PROMPTS);
                  }}
                />
              </div>
            ) : (
              <div
                ref={cardsRef}
                id={cardsId}
                className={cn('grid grid-cols-1 gap-3 px-4 pb-3', !isSearchActive && 'pt-3')}
                role="list"
                aria-label={`${String(resultCount)} prompt${resultCount !== 1 ? 's' : ''} found`}
              >
                {finalFilteredPrompts.map((prompt: Prompt, index) => {
                  const key = cardKeys[index] ?? '';
                  // Its place in the list when the list changed. None for a card keyed anew since, the same Prompts
                  // listed, as a Prompt whose twin by id is deleted takes the twin's key: it shows with no rise
                  const place = risePlaces.get(key);
                  // An item of the list: a screen reader counts the Prompts as it enters it. Scrolled to
                  // after a move, it keeps the 12px of the list's gap and padding clear around it
                  return (
                    <div
                      key={key}
                      role="listitem"
                      className={cn('min-w-0 scroll-my-3', place !== undefined && !risen.has(key) && riseClass)}
                      style={{ animationDelay: `${String(Math.min(place ?? index, MOTION.listStaggerSteps) * MOTION.listStagger)}ms` }}
                      onAnimationEnd={(event) => { handleRiseEnd(key, event); }}
                    >
                      <PromptCard
                        prompt={prompt}
                        categories={categories}
                        onEdit={onEditPrompt}
                        onTogglePin={onTogglePin}
                        onCopy={onCopyPrompt}
                        showToast={showToast}
                        searchQuery={debouncedQuery}
                        copyButtonRef={index === 0 ? firstCopyRef : undefined}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};

export default LibraryView;