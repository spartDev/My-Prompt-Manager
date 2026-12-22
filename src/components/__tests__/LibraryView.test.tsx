import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ALL_PROMPTS } from '../../services/libraryFilter';
import { triggerChromeStorageChange } from '../../test/mocks';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import type { Category, LibraryFilter, Prompt } from '../../types';
import type { UseSearchWithDebounceReturn } from '../../types/hooks';
import LibraryView from '../LibraryView';

const { getSettings, sortPrompts } = vi.hoisted(() => ({
  getSettings: vi.fn(),
  sortPrompts: vi.fn((prompts: unknown[]) => prompts)
}));

// Mock the storage and prompt manager singletons
vi.mock('../../services/storage', () => ({
  StorageManager: {
    getInstance: vi.fn(() => ({
      getSettings,
      updateSettings: vi.fn().mockResolvedValue(undefined)
    }))
  }
}));

vi.mock('../../services/promptManager', () => ({
  PromptManager: {
    getInstance: vi.fn(() => ({ sortPrompts }))
  }
}));

const defaultCategories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' }
];

const defaultPrompts: Prompt[] = [
  {
    id: 'prompt-1',
    title: 'Test Prompt',
    content: 'Hello world',
    category: 'Work',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
];

const createMockSearchWithDebounce = (prompts: Prompt[] = defaultPrompts, query = ''): UseSearchWithDebounceReturn => ({
  query,
  debouncedQuery: query,
  filteredPrompts: prompts,
  highlightedResults: [],
  isSearching: false,
  setQuery: vi.fn(),
  clearSearch: vi.fn()
});

const defaultProps = {
  prompts: defaultPrompts,
  categories: defaultCategories,
  searchWithDebounce: createMockSearchWithDebounce(),
  libraryFilter: ALL_PROMPTS,
  onAddNew: vi.fn(),
  onCreateFromSearch: vi.fn(),
  onEditPrompt: vi.fn(),
  onTogglePin: vi.fn(),
  onCopyPrompt: vi.fn(),
  showToast: vi.fn(),
  onLibraryFilterChange: vi.fn(),
  loading: false,
  context: 'popup' as const
};

/** A Library whose filter is held in state, starting on the Never used review */
const ReviewHarness = ({ prompts }: { prompts: Prompt[] }) => {
  const [filter, setFilter] = useState<LibraryFilter>({ kind: 'neverUsed' });
  return (
    <LibraryView
      {...defaultProps}
      prompts={prompts}
      searchWithDebounce={createMockSearchWithDebounce(prompts)}
      libraryFilter={filter}
      onLibraryFilterChange={setFilter}
    />
  );
};

/** A Library on the Work Category whose search finds nothing there, and `foundUnderAll` under All */
const SearchAllHarness = ({ library, foundUnderAll }: { library: Prompt[]; foundUnderAll: Prompt[] }) => {
  const [filter, setFilter] = useState<LibraryFilter>({ kind: 'category', categoryId: 'work' });
  return (
    <LibraryView
      {...defaultProps}
      prompts={library}
      searchWithDebounce={createMockSearchWithDebounce(filter.kind === 'all' ? foundUnderAll : [], 'pinned')}
      libraryFilter={filter}
      onLibraryFilterChange={setFilter}
    />
  );
};

describe('LibraryView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSettings.mockResolvedValue({ sortOrder: 'updatedAt', sortDirection: 'desc' });
  });

  describe('Header rendering', () => {
    it('renders the main header with title', () => {
      render(<LibraryView {...defaultProps} />);
      expect(screen.getByRole('heading', { name: /my prompt manager/i })).toBeInTheDocument();
    });

    it('shows the prompt count as subtitle', () => {
      render(<LibraryView {...defaultProps} />);
      const subtitle = screen.getByText('1 prompt');
      expect(subtitle).toHaveAttribute('aria-live', 'polite');
    });

    it('shows "X of N prompts" when search or filter narrows the list', () => {
      const prompts: Prompt[] = [
        ...defaultPrompts,
        { ...defaultPrompts[0], id: 'prompt-2', title: 'Other', category: 'Uncategorized' }
      ];
      render(
        <LibraryView
          {...defaultProps}
          prompts={prompts}
          searchWithDebounce={createMockSearchWithDebounce(prompts)}
          libraryFilter={{ kind: 'category', categoryId: 'work' }}
        />
      );
      expect(screen.getByText('1 of 2 prompts')).toBeInTheDocument();
    });

    it('no longer renders the Analytics and Settings header buttons or the footer', () => {
      render(<LibraryView {...defaultProps} />);
      expect(screen.queryByRole('button', { name: /view analytics/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /open settings/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    });
  });

  describe('Close button in sidepanel context', () => {
    it('renders close button in sidepanel context', () => {
      render(<LibraryView {...defaultProps} context="sidepanel" />);
      expect(screen.getByRole('button', { name: /close side panel/i })).toBeInTheDocument();
    });

    it('does not render close button in popup context', () => {
      render(<LibraryView {...defaultProps} context="popup" />);
      expect(screen.queryByRole('button', { name: /close side panel/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^close$/i })).not.toBeInTheDocument();
    });
  });

  describe('New button', () => {
    it('ends the search row, out of the header bar and of the search landmark', () => {
      render(<LibraryView {...defaultProps} context="sidepanel" />);

      const newButton = screen.getByRole('button', { name: 'Add new prompt' });
      const search = screen.getByRole('search', { name: 'Search prompts' });
      expect(search).toContainElement(screen.getByRole('searchbox'));
      expect(search).not.toContainElement(newButton);
      expect(search.parentElement).toContainElement(newButton);
      expect(screen.getByRole('heading', { level: 1 }).closest('div.p-6')).not.toContainElement(newButton);
    });

    it('comes after the search field and before the Library filter', () => {
      render(<LibraryView {...defaultProps} />);

      const newButton = screen.getByRole('button', { name: 'Add new prompt' });
      const after = Node.DOCUMENT_POSITION_FOLLOWING;
      expect(screen.getByRole('searchbox').compareDocumentPosition(newButton) & after).toBeTruthy();
      expect(newButton.compareDocumentPosition(screen.getByRole('radiogroup', { name: 'Library filter' })) & after).toBeTruthy();
    });

    it('opens the editor on a new Prompt', async () => {
      const onAddNew = vi.fn();
      render(<LibraryView {...defaultProps} onAddNew={onAddNew} />);

      await userEvent.click(screen.getByRole('button', { name: 'Add new prompt' }));

      expect(onAddNew).toHaveBeenCalledTimes(1);
    });

    it('waits while the Library loads', () => {
      render(<LibraryView {...defaultProps} loading />);

      expect(screen.getByRole('button', { name: 'Add new prompt' })).toBeDisabled();
    });
  });

  describe('Empty Library', () => {
    const emptyProps = { ...defaultProps, prompts: [], searchWithDebounce: createMockSearchWithDebounce([]) };

    it('shows its empty state under the header, with a title of its own', () => {
      render(<LibraryView {...emptyProps} />);

      const empty = screen.getByTestId('library-empty');
      expect(within(empty).getByRole('heading', { level: 2, name: 'Your library is empty' })).toBeInTheDocument();
      expect(empty).toHaveTextContent('Add variables for the parts that change');
      // The header stays: its title and the count
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(screen.getByText('0 prompts')).toBeInTheDocument();
    });

    it('has no New button: "Write your first prompt" is the one way in', () => {
      render(<LibraryView {...emptyProps} context="sidepanel" />);

      expect(screen.queryByRole('button', { name: 'Add new prompt' })).not.toBeInTheDocument();
    });

    it('hides the search and the Library filters: there is nothing to search', () => {
      render(<LibraryView {...emptyProps} />);

      expect(screen.queryByRole('search')).not.toBeInTheDocument();
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('opens the editor from "Write your first prompt"', async () => {
      const onAddNew = vi.fn();
      render(<LibraryView {...emptyProps} onAddNew={onAddNew} />);

      await userEvent.click(screen.getByRole('button', { name: 'Write your first prompt' }));

      expect(onAddNew).toHaveBeenCalledTimes(1);
    });

    it('offers "Import a backup" only when the app can open the import', async () => {
      const onImportBackup = vi.fn();
      const { rerender } = render(<LibraryView {...emptyProps} />);
      expect(screen.queryByRole('button', { name: 'Import a backup' })).not.toBeInTheDocument();

      rerender(<LibraryView {...emptyProps} onImportBackup={onImportBackup} />);
      await userEvent.click(screen.getByRole('button', { name: 'Import a backup' }));

      expect(onImportBackup).toHaveBeenCalledTimes(1);
    });

    it('offers neither a pack nor a shortcut, which the app does not have', () => {
      render(<LibraryView {...emptyProps} onImportBackup={vi.fn()} />);

      expect(screen.queryByRole('button', { name: /pack/i })).not.toBeInTheDocument();
      expect(within(screen.getByTestId('library-empty')).getAllByRole('button')).toHaveLength(2);
    });

    it('keeps its illustration away from assistive technology', () => {
      render(<LibraryView {...emptyProps} />);

      expect(screen.getByText('{{name}}').closest('[aria-hidden="true"]')).not.toBeNull();
    });

    it('gives way to the list as soon as a Prompt exists, and comes back when the last one goes', () => {
      const { rerender } = render(<LibraryView {...emptyProps} />);
      expect(screen.getByTestId('library-empty')).toBeInTheDocument();

      rerender(<LibraryView {...defaultProps} />);
      expect(screen.queryByTestId('library-empty')).not.toBeInTheDocument();
      expect(screen.getByText('Test Prompt')).toBeInTheDocument();
      expect(screen.getByRole('search')).toBeInTheDocument();

      rerender(<LibraryView {...emptyProps} />);
      expect(screen.getByTestId('library-empty')).toBeInTheDocument();
    });

    it('clears the search and goes back to All, which nobody can see or change while it shows', () => {
      const searchWithDebounce = createMockSearchWithDebounce([], 'stale');
      const onLibraryFilterChange = vi.fn();
      render(<LibraryView {...emptyProps} searchWithDebounce={searchWithDebounce} libraryFilter={{ kind: 'pinned' }} onLibraryFilterChange={onLibraryFilterChange} />);

      expect(searchWithDebounce.clearSearch).toHaveBeenCalled();
      expect(onLibraryFilterChange).toHaveBeenCalledWith(ALL_PROMPTS);
    });

    it('leaves the search and the Library filter alone when they are already at rest', () => {
      const searchWithDebounce = createMockSearchWithDebounce([]);
      const onLibraryFilterChange = vi.fn();
      render(<LibraryView {...emptyProps} searchWithDebounce={searchWithDebounce} onLibraryFilterChange={onLibraryFilterChange} />);

      expect(searchWithDebounce.clearSearch).not.toHaveBeenCalled();
      expect(onLibraryFilterChange).not.toHaveBeenCalled();
    });

    it('gives the keyboard to "Write your first prompt" when the Prompt that had it was the last', () => {
      const onLibraryFilterFocused = vi.fn();
      render(<LibraryView {...emptyProps} focusLibraryFilter={true} onLibraryFilterFocused={onLibraryFilterFocused} />);

      expect(screen.getByRole('button', { name: 'Write your first prompt' })).toHaveFocus();
      expect(onLibraryFilterFocused).toHaveBeenCalledTimes(1);
    });

    it('does not show while the Library loads', () => {
      render(<LibraryView {...emptyProps} loading={true} />);

      expect(screen.queryByTestId('library-empty')).not.toBeInTheDocument();
    });
  });

  describe('Loading state', () => {
    // My-Prompt-Manager-21d9: only while there is no Prompt to show, as before the first read lands
    it('shows the loading state while a read runs and the Library has no Prompt to show', () => {
      render(<LibraryView {...defaultProps} prompts={[]} searchWithDebounce={createMockSearchWithDebounce([])} loading={true} />);
      expect(screen.getByRole('status')).toHaveTextContent(/loading your prompts/i);
      expect(screen.queryByTestId('prompt-card')).not.toBeInTheDocument();
      expect(screen.queryByTestId('search-status')).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-21d9: the loading state replaced the cards at every read and write of the Library,
    // and a card's control that had the keyboard left it on the document
    describe('a read or a write of a Library that has Prompts (My-Prompt-Manager-21d9)', () => {
      const library: Prompt[] = [
        { id: 'prompt-1', title: 'Draft email', content: 'Dear team', category: 'Work', createdAt: 1, updatedAt: 1 },
        { id: 'prompt-2', title: 'Summarize', content: 'In short', category: 'Uncategorized', createdAt: 2, updatedAt: 2 }
      ];
      /** What the read brings back: the same Prompts, new objects, one of them changed elsewhere */
      const read: Prompt[] = library.map(prompt => ({ ...prompt, content: `${prompt.content} again`, updatedAt: prompt.updatedAt + 10 }));
      const libraryAt = (prompts: Prompt[], loading: boolean) => (
        <LibraryView {...defaultProps} prompts={prompts} searchWithDebounce={createMockSearchWithDebounce(prompts)} loading={loading} />
      );

      it.each([
        { control: 'Edit Summarize' },
        { control: 'Pin Summarize' },
        { control: 'Copy content of Summarize to clipboard' },
        { control: 'Share Summarize' }
      ] as const)('the cards stay while it runs, and $control keeps the keyboard at every commit, never on the document', ({ control }) => {
        const keyboard = keyboardAtCommits();
        const { rerender } = render(keyboard.wrap(libraryAt(library, false)));
        const button = screen.getByRole('button', { name: control });
        act(() => { button.focus(); });
        keyboard.start();

        rerender(keyboard.wrap(libraryAt(library, true)));

        expect(keyboard.onDocument()).toEqual([]);
        expect(button).toHaveFocus();
        expect(screen.queryByText(/loading your prompts/i)).not.toBeInTheDocument();
        expect(screen.getAllByTestId('prompt-card')).toHaveLength(2);
        // The count and the search's status stay with the cards they speak of
        expect(screen.getByText('2 prompts')).toBeInTheDocument();
        expect(screen.getByTestId('search-status')).toBeInTheDocument();

        rerender(keyboard.wrap(libraryAt(read, false)));

        expect(button.isConnected).toBe(true);
        expect(button).toHaveFocus();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
      });

      // What the read brings can take the card whose control has the keyboard out of the active Library
      // filter, as the Undo of a deleted Category's read takes its Prompts back out of Uncategorized: the
      // control leaves with its card, and the active pill takes the keyboard in the commit that removes it.
      // Under All every Prompt is listed: a card leaves it only with its Prompt, deleted from another
      // surface, which with the active Category's last Prompt brings the filter back on All
      const notes: Prompt = { id: 'prompt-3', title: 'Notes', content: 'To keep', category: 'Uncategorized', createdAt: 3, updatedAt: 3 };
      it.each([
        {
          read: 'moves Summarize to Work',
          pill: 'Uncategorized',
          before: [...library, notes],
          after: [library[0], { ...library[1], category: 'Work', updatedAt: 12 }, notes]
        },
        {
          // The last Prompt of Uncategorized, deleted from another surface
          read: 'finds Summarize deleted',
          pill: 'All',
          before: library,
          after: [library[0]]
        }
      ])('a read that $read, the Library on Uncategorized and Summarize\'s Pin with the keyboard: the $pill pill, the active one once the read lands, takes the keyboard in the commit that removes the Pin, never on the document', ({ pill, before, after }) => {
        const uncategorizedAt = (prompts: Prompt[]) => (
          <LibraryView
            {...defaultProps}
            prompts={prompts}
            searchWithDebounce={createMockSearchWithDebounce(prompts)}
            libraryFilter={{ kind: 'category', categoryId: 'default' }}
            loading={false}
          />
        );
        const keyboard = keyboardAtCommits();
        const { rerender } = render(keyboard.wrap(uncategorizedAt(before)));
        const pin = screen.getByRole('button', { name: 'Pin Summarize' });
        act(() => { pin.focus(); });
        keyboard.start();

        rerender(keyboard.wrap(uncategorizedAt(after)));

        expect(pin).not.toBeInTheDocument();
        const filter = screen.getByRole('radiogroup', { name: 'Library filter' });
        expect(within(filter).getByRole('radio', { name: pill })).toHaveFocus();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
      });

      // The same for any change that takes the card away: the Prompt unpinned from its card under Pinned
      it('Summarize unpinned from its card, the Library on Pinned: the Pinned pill takes the keyboard in the commit that removes the card, never on the document', () => {
        const pinned: Prompt[] = library.map(prompt => ({ ...prompt, pinned: true }));
        const pinnedAt = (prompts: Prompt[]) => (
          <LibraryView
            {...defaultProps}
            prompts={prompts}
            searchWithDebounce={createMockSearchWithDebounce(prompts)}
            libraryFilter={{ kind: 'pinned' }}
            loading={false}
          />
        );
        const keyboard = keyboardAtCommits();
        const { rerender } = render(keyboard.wrap(pinnedAt(pinned)));
        const unpin = screen.getByRole('button', { name: 'Unpin Summarize' });
        act(() => { unpin.focus(); });
        keyboard.start();

        rerender(keyboard.wrap(pinnedAt(pinned.map(prompt => (prompt.id === 'prompt-2' ? { ...prompt, pinned: false } : prompt)))));

        expect(unpin).not.toBeInTheDocument();
        expect(within(screen.getByRole('radiogroup', { name: 'Library filter' })).getByRole('radio', { name: 'Pinned' })).toHaveFocus();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('a read that takes a card out of the list while the keyboard is outside the cards moves nothing', () => {
        const keyboard = keyboardAtCommits();
        const { rerender } = render(keyboard.wrap(libraryAt(library, false)));
        const search = screen.getByRole('searchbox');
        act(() => { search.focus(); });
        keyboard.start();

        rerender(keyboard.wrap(libraryAt(library.slice(0, 1), false)));

        expect(screen.queryByRole('button', { name: 'Pin Summarize' })).not.toBeInTheDocument();
        expect(search).toHaveFocus();
        expect(keyboard.onDocument()).toEqual([]);
      });
    });

    // My-Prompt-Manager-xhtx: the Library filter was disabled while the Library was read or written, so
    // the review filter's pill could not take the keyboard as Review left with Analytics
    it('keeps the Library filter at hand while the Library is read or written: no pill disabled, a press changes the filter', async () => {
      const onLibraryFilterChange = vi.fn();
      render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'neverUsed' }} onLibraryFilterChange={onLibraryFilterChange} loading />);

      for (const radio of screen.getAllByRole('radio')) {
        expect(radio).toBeEnabled();
      }
      expect(screen.getByRole('button', { name: 'Clear the Never used filter' })).toBeEnabled();
      await userEvent.click(screen.getByRole('radio', { name: 'Pinned' }));

      expect(onLibraryFilterChange).toHaveBeenCalledWith({ kind: 'pinned' });
    });

    it('gives the keyboard to the active pill when asked while the Library is read, as Review asks it, and says it is done', () => {
      const onLibraryFilterFocused = vi.fn();

      render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'neverUsed' }} focusLibraryFilter onLibraryFilterFocused={onLibraryFilterFocused} loading />);

      expect(screen.getByRole('radio', { name: 'Never used' })).toHaveFocus();
      expect(onLibraryFilterFocused).toHaveBeenCalledTimes(1);
    });

    describe('the Library read found empty', () => {
      const emptied = { ...defaultProps, prompts: [], searchWithDebounce: createMockSearchWithDebounce([]) };
      const writeFirst = (): HTMLElement => screen.getByRole('button', { name: /write your first prompt/i });

      it('while a pill has the keyboard: the pill leaves with the Library filter, and "Write your first prompt" takes the keyboard', () => {
        const { rerender } = render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'neverUsed' }} loading />);
        const pill = screen.getByRole('radio', { name: 'Never used' });
        act(() => { pill.focus(); });

        rerender(<LibraryView {...emptied} libraryFilter={{ kind: 'neverUsed' }} loading={false} />);

        expect(pill).not.toBeInTheDocument();
        expect(writeFirst()).toHaveFocus();
      });

      it('with the keyboard on no element, as at an opening: it stays there', () => {
        const { rerender } = render(<LibraryView {...defaultProps} loading />);

        rerender(<LibraryView {...emptied} loading={false} />);

        expect(writeFirst()).toBeInTheDocument();
        expect(document.body).toHaveFocus();
      });

      it('with the keyboard on a control that stays: it stays there', () => {
        const elsewhere = document.createElement('button');
        document.body.append(elsewhere);
        try {
          const { rerender } = render(<LibraryView {...defaultProps} loading />);
          elsewhere.focus();

          rerender(<LibraryView {...emptied} loading={false} />);

          expect(elsewhere).toHaveFocus();
        } finally {
          elsewhere.remove();
        }
      });
    });
  });

  describe('Prompt list', () => {
    it('renders prompts when they exist', () => {
      render(<LibraryView {...defaultProps} />);
      expect(screen.getByText('Test Prompt')).toBeInTheDocument();
    });

    // axe's aria-required-children, on the Library the Welcome leaves for (My-Prompt-Manager-ojz.10)
    it('gives each Prompt card as an item of the list, so a screen reader counts the Prompts', () => {
      render(<LibraryView {...defaultProps} />);

      const list = screen.getByRole('list', { name: /prompts? found$/ });
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(defaultPrompts.length);
      for (const [index, item] of items.entries()) {
        expect(within(item).getByRole('article')).toHaveAccessibleName(defaultPrompts[index]?.title ?? '');
      }
    });
  });

  describe('Library filter', () => {
    const pinned: Prompt = { ...defaultPrompts[0], id: 'prompt-pinned', title: 'Pinned One', category: 'Uncategorized', pinned: true };
    const used: Prompt = { ...defaultPrompts[0], id: 'prompt-used', title: 'Used One', usageCount: 3 };
    const library = [...defaultPrompts, pinned, used];

    const renderWith = (libraryFilter: LibraryFilter, overrides: Partial<typeof defaultProps> = {}) =>
      render(
        <LibraryView
          {...defaultProps}
          prompts={library}
          searchWithDebounce={createMockSearchWithDebounce(library)}
          libraryFilter={libraryFilter}
          {...overrides}
        />
      );

    const cardTitles = () => screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);

    it('shows the Library filter pills instead of the category and sort menus', () => {
      renderWith(ALL_PROMPTS);

      expect(screen.getByRole('radiogroup', { name: 'Library filter' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /filter by category/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /sort order/i })).not.toBeInTheDocument();
    });

    it('offers a pill only for Categories that hold a Prompt', () => {
      render(<LibraryView {...defaultProps} />);

      expect(screen.getByRole('radio', { name: 'Work' })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Uncategorized' })).not.toBeInTheDocument();
    });

    it('moves focus to All when Show all prompts leaves an emptied review', async () => {
      const user = userEvent.setup();
      render(<ReviewHarness prompts={[used]} />);

      await user.click(screen.getByRole('button', { name: 'Show all prompts' }));

      expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
    });

    it('reports the pill pressed', async () => {
      const user = userEvent.setup();
      const onLibraryFilterChange = vi.fn();
      renderWith(ALL_PROMPTS, { onLibraryFilterChange });

      await user.click(screen.getByRole('radio', { name: 'Pinned' }));

      expect(onLibraryFilterChange).toHaveBeenCalledWith({ kind: 'pinned' });
    });

    it('lists only Pinned Prompts under Pinned', () => {
      renderWith({ kind: 'pinned' });

      expect(screen.getByRole('radio', { name: 'Pinned' })).toHaveAttribute('aria-checked', 'true');
      expect(cardTitles()).toEqual(['Pinned One']);
    });

    it('lists only Prompts inserted at least once under Most Used', () => {
      renderWith({ kind: 'mostUsed' });

      expect(cardTitles()).toEqual(['Used One']);
    });

    it('lists only the Prompts of the chosen Category', () => {
      renderWith({ kind: 'category', categoryId: 'default' });

      expect(cardTitles()).toEqual(['Pinned One']);
    });

    it('returns to All once the active Category holds no Prompt', async () => {
      const onLibraryFilterChange = vi.fn();
      render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'category', categoryId: 'default' }} onLibraryFilterChange={onLibraryFilterChange} />);

      expect(screen.getByRole('radio', { name: 'All' })).toHaveAttribute('aria-checked', 'true');
      await waitFor(() => { expect(onLibraryFilterChange).toHaveBeenCalledWith(ALL_PROMPTS); });
    });

    it('keeps the chosen filter while the Library is loading', () => {
      const onLibraryFilterChange = vi.fn();
      render(
        <LibraryView
          {...defaultProps}
          prompts={[]}
          categories={[]}
          libraryFilter={{ kind: 'category', categoryId: 'work' }}
          onLibraryFilterChange={onLibraryFilterChange}
          loading
        />
      );

      expect(onLibraryFilterChange).not.toHaveBeenCalled();
    });

    it('searches inside the active filter and offers to search all prompts when nothing matches', async () => {
      const user = userEvent.setup();
      const onLibraryFilterChange = vi.fn();
      const clearSearch = vi.fn();
      const search = { ...createMockSearchWithDebounce([pinned], 'pinned'), clearSearch };
      renderWith({ kind: 'category', categoryId: 'work' }, { searchWithDebounce: search, onLibraryFilterChange });

      expect(screen.getByRole('region', { name: /no search results/i })).toHaveTextContent('Nothing in Work matches your search');
      await user.click(screen.getByRole('button', { name: 'Search all prompts' }));

      expect(onLibraryFilterChange).toHaveBeenCalledWith(ALL_PROMPTS);
      expect(clearSearch).not.toHaveBeenCalled();
    });

    it('moves the keyboard to All when Search all prompts leaves with its filter', async () => {
      const user = userEvent.setup();
      render(<SearchAllHarness library={library} foundUnderAll={[pinned]} />);

      await user.click(screen.getByRole('button', { name: 'Search all prompts' }));

      expect(screen.queryByRole('button', { name: 'Search all prompts' })).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
    });

    it('does not offer to search all prompts when All finds nothing', () => {
      renderWith(ALL_PROMPTS, { searchWithDebounce: createMockSearchWithDebounce([], 'zzz') });

      expect(screen.getByRole('region', { name: /no search results/i })).toHaveTextContent('Nothing called “zzz” yet');
      expect(screen.queryByRole('button', { name: 'Search all prompts' })).not.toBeInTheDocument();
    });

    it('offers to create the Prompt a search did not find, titled with the search', async () => {
      const user = userEvent.setup();
      const onCreateFromSearch = vi.fn();
      renderWith(ALL_PROMPTS, { searchWithDebounce: createMockSearchWithDebounce([], '  Weekly report '), onCreateFromSearch });

      const empty = screen.getByRole('region', { name: /no search results/i });
      expect(empty).toHaveTextContent('Nothing called “Weekly report” yet');
      expect(empty).toHaveClass('animate-empty-rise', 'border-dashed');
      await user.click(screen.getByRole('button', { name: 'Create it' }));

      expect(onCreateFromSearch).toHaveBeenCalledWith('Weekly report', undefined);
    });

    it('shows the empty Library, not a search with no result, when a search outlives the last Prompt', () => {
      render(<LibraryView {...defaultProps} prompts={[]} searchWithDebounce={createMockSearchWithDebounce([], 'First idea')} />);

      expect(screen.getByTestId('library-empty')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /no search results/i })).not.toBeInTheDocument();
    });

    it('holds Create it back while the field shows a search not looked up yet', async () => {
      const user = userEvent.setup();
      const onCreateFromSearch = vi.fn();
      // The field already reads "zzz report"; the search that found nothing is still "zzz"
      const search = { ...createMockSearchWithDebounce([], 'zzz'), query: 'zzz report', isSearching: true };
      renderWith(ALL_PROMPTS, { searchWithDebounce: search, onCreateFromSearch });

      const create = screen.getByRole('button', { name: 'Create it' });
      expect(create).toBeDisabled();
      await user.click(create);

      expect(onCreateFromSearch).not.toHaveBeenCalled();
    });

    it('creates it in the Category of the active Library filter', async () => {
      const user = userEvent.setup();
      const onCreateFromSearch = vi.fn();
      renderWith({ kind: 'category', categoryId: 'work' }, { searchWithDebounce: createMockSearchWithDebounce([pinned], 'zzz'), onCreateFromSearch });

      await user.click(screen.getByRole('button', { name: 'Create it' }));

      expect(onCreateFromSearch).toHaveBeenCalledWith('zzz', 'Work');
    });

    it('heads the list of a search with Results and announces the number found', () => {
      renderWith(ALL_PROMPTS, { searchWithDebounce: createMockSearchWithDebounce([pinned, used], 'e') });

      const header = screen.getByTestId('list-header');
      expect(header).toHaveTextContent('Results');
      const status = screen.getByRole('status');
      expect(status).toHaveAttribute('aria-live', 'polite');
      expect(status).toHaveTextContent('2 results');
      // The number shown is the same one, not said twice
      expect(within(header).getByText('2')).toHaveAttribute('aria-hidden', 'true');
      // The count of the header is no longer announced as well
      expect(screen.getByText(/^2 of \d+ prompts$/)).not.toHaveAttribute('aria-live');
    });

    it('keeps the name of the active Library filter as the heading of a search', () => {
      renderWith({ kind: 'category', categoryId: 'work' }, { searchWithDebounce: createMockSearchWithDebounce([pinned], 'pinned') });

      expect(screen.getByTestId('list-header')).toHaveTextContent('Work');
      expect(screen.getByTestId('list-header')).not.toHaveTextContent('Results');
    });

    it('announces a search that found nothing', () => {
      renderWith(ALL_PROMPTS, { searchWithDebounce: createMockSearchWithDebounce([], 'zzz') });

      expect(screen.getByRole('status')).toHaveTextContent('No results');
    });

    it('shows no list heading without a search', () => {
      renderWith(ALL_PROMPTS);

      expect(screen.queryByTestId('list-header')).not.toBeInTheDocument();
      // The status is already there, saying nothing: its first number is then a change, which is announced
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    describe('cards rising', () => {
      const riseOf = () => screen.getAllByTestId('prompt-card').map(card => card.parentElement?.className ?? '');
      const withSearch = (found: Prompt[], query: string) => (
        <LibraryView {...defaultProps} prompts={library} searchWithDebounce={createMockSearchWithDebounce(found, query)} />
      );

      it('rise one after the other, each a step later, up to a last step', () => {
        const many = Array.from({ length: 11 }, (_, index) => ({ ...defaultPrompts[0], id: `p-${String(index)}`, title: `Prompt ${String(index)}` }));
        render(<LibraryView {...defaultProps} prompts={many} searchWithDebounce={createMockSearchWithDebounce(many)} />);

        const delays = screen.getAllByTestId('prompt-card').map(card => card.parentElement?.style.animationDelay);
        expect(delays.slice(0, 3)).toEqual(['0ms', '50ms', '100ms']);
        expect(delays.slice(8)).toEqual(['400ms', '400ms', '400ms']);
        expect(riseOf().every(className => className.includes('animate-list-rise'))).toBe(true);
      });

      it('do not rise again at a keystroke that lists the same Prompts', () => {
        const { rerender } = render(withSearch([pinned, used], 'on'));
        const before = riseOf();

        rerender(withSearch([pinned, used], 'one'));

        expect(riseOf()).toEqual(before);
      });

      it('rise again when the Prompts listed change, without being mounted anew', () => {
        const { rerender } = render(withSearch([pinned, used], 'one'));
        const before = riseOf();
        const card = screen.getAllByTestId('prompt-card')[0];

        rerender(withSearch([pinned], 'pinned'));

        expect(riseOf()[0]).not.toBe(before[0]);
        expect(riseOf()[0]).toMatch(/animate-list-rise(-again)?/);
        expect(screen.getAllByTestId('prompt-card')[0]).toBe(card);
      });

      it('keep their rise as it was when a pin only reorders them', () => {
        const { rerender } = render(<LibraryView {...defaultProps} prompts={library} searchWithDebounce={createMockSearchWithDebounce(library)} />);
        const before = riseOf();

        const reordered = [used, pinned, ...defaultPrompts];
        rerender(<LibraryView {...defaultProps} prompts={reordered} searchWithDebounce={createMockSearchWithDebounce(reordered)} />);

        expect(riseOf()).toEqual(before);
      });

      // Chrome starts a CSS animation over on a node moved in the document: a card a reorder moved, still
      // wearing its rise, faded out and rose again (My-Prompt-Manager-gdfa). Each card leaves its rise at its
      // own end, so a card that has risen never replays it, whatever its siblings do (My-Prompt-Manager-fbl4)
      it('leave their rise each at its own end, so a pin that reorders a card that has risen plays none, and wear it again when the Prompts listed change', () => {
        const { rerender } = render(<LibraryView {...defaultProps} prompts={library} searchWithDebounce={createMockSearchWithDebounce(library)} />);
        const item = (title: string) => screen.getByRole('heading', { level: 3, name: title }).closest('[role="listitem"]') as HTMLElement;
        // The titles of the cards that wear a rise, in alphabetical order
        const rising = () => screen.getAllByRole('listitem')
          .filter(listItem => listItem.className.includes('animate-list-rise'))
          .map(listItem => within(listItem).getByRole('heading', { level: 3 }).textContent)
          .sort();
        expect(rising()).toEqual(['Pinned One', 'Test Prompt', 'Used One']);

        // Neither an animation inside the card, nor keyframes of the other twin
        fireEvent.animationEnd(within(item('Pinned One')).getByTestId('prompt-card'), { animationName: 'card-rise' });
        fireEvent.animationEnd(item('Pinned One'), { animationName: 'card-rise-again' });
        expect(rising()).toEqual(['Pinned One', 'Test Prompt', 'Used One']);

        fireEvent.animationEnd(item('Pinned One'), { animationName: 'card-rise' });
        expect(rising()).toEqual(['Test Prompt', 'Used One']);

        const reordered = [used, pinned, ...defaultPrompts];
        rerender(<LibraryView {...defaultProps} prompts={reordered} searchWithDebounce={createMockSearchWithDebounce(reordered)} />);
        expect(rising()).toEqual(['Test Prompt', 'Used One']);

        fireEvent.animationEnd(item('Used One'), { animationName: 'card-rise' });
        fireEvent.animationEnd(item('Test Prompt'), { animationName: 'card-rise' });
        expect(rising()).toEqual([]);

        rerender(<LibraryView {...defaultProps} prompts={reordered} searchWithDebounce={createMockSearchWithDebounce([used, pinned])} />);
        expect(rising()).toEqual(['Pinned One', 'Used One']);
        expect(screen.getAllByRole('listitem').every(listItem => listItem.className.includes('animate-list-rise-again'))).toBe(true);
      });

      // A delay changed under a running rise moves it on or back at once: the bottom card pinned mid-rise went
      // from 0.42 to full opacity in one frame (My-Prompt-Manager-fbl4)
      it('keep the delay of their place when the list changed, when a pin reorders them, until the list changes again', () => {
        const at = (minutes: number) => Date.UTC(2026, 0, 1, 12, minutes);
        const titled = (title: string, minutes: number, isPinned = false): Prompt => ({
          ...defaultPrompts[0], id: title.toLowerCase(), title, pinned: isPinned, createdAt: at(minutes), updatedAt: at(minutes)
        });
        // The list in the order given (sortPrompts is mocked): Charlie pinned comes first
        const before = [titled('Alpha', 3), titled('Bravo', 2), titled('Charlie', 1)];
        const afterPin = [titled('Charlie', 1, true), before[0], before[1]] as Prompt[];
        const delays = () => Object.fromEntries(screen.getAllByRole('listitem').map(listItem => [
          within(listItem).getByRole('heading', { level: 3 }).textContent, listItem.style.animationDelay
        ]));
        const { rerender } = render(<LibraryView {...defaultProps} prompts={before} searchWithDebounce={createMockSearchWithDebounce(before)} />);
        expect(cardTitles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
        expect(delays()).toEqual({ Alpha: '0ms', Bravo: '50ms', Charlie: '100ms' });

        rerender(<LibraryView {...defaultProps} prompts={afterPin} searchWithDebounce={createMockSearchWithDebounce(afterPin)} />);
        expect(cardTitles()).toEqual(['Charlie', 'Alpha', 'Bravo']);
        expect(delays()).toEqual({ Alpha: '0ms', Bravo: '50ms', Charlie: '100ms' });

        rerender(<LibraryView {...defaultProps} prompts={afterPin} searchWithDebounce={createMockSearchWithDebounce([afterPin[0], afterPin[2]] as Prompt[])} />);
        expect(cardTitles()).toEqual(['Charlie', 'Bravo']);
        expect(delays()).toEqual({ Charlie: '0ms', Bravo: '50ms' });
      });

      // Two Prompts share an id while storage refuses the read's new one (My-Prompt-Manager-3dh7): the second
      // one's card is keyed `twin#2`. Once the first is deleted, the second takes the key `twin`, a card new to
      // React, while the Prompts listed stay the same: no list change, so no rise, though the card is mounted anew
      it('do not rise in a card keyed anew while the Prompts listed stay the same', () => {
        const first: Prompt = { ...defaultPrompts[0], id: 'twin', title: 'Alpha' };
        const second: Prompt = { ...defaultPrompts[0], id: 'twin', title: 'Bravo', pinned: true };
        const pinnedOf = (prompts: Prompt[]) => (
          <LibraryView {...defaultProps} prompts={prompts} searchWithDebounce={createMockSearchWithDebounce(prompts)} libraryFilter={{ kind: 'pinned' }} />
        );
        const { rerender } = render(pinnedOf([first, second]));
        const before = screen.getByRole('listitem');
        expect(cardTitles()).toEqual(['Bravo']);
        expect(before.className).toMatch(/animate-list-rise/);
        fireEvent.animationEnd(before, { animationName: 'card-rise' });
        expect(before.className).not.toMatch(/animate-list-rise/);

        rerender(pinnedOf([second]));

        const after = screen.getByRole('listitem');
        expect(cardTitles()).toEqual(['Bravo']);
        expect(after).not.toBe(before);
        expect(after.className).not.toMatch(/animate-list-rise/);
      });

      // Each card's end copied the cards that had risen before it: a list's rise cost work quadratic in its
      // cards, most of them ending in one batch (every card from the ninth ends at once), 133 ms of copies at the
      // 5,000 Prompts a Library holds (Copilot on PR #886, My-Prompt-Manager-fbl4). Counted as the cards' keys put
      // into a Set while one batch of 200 ends runs: 20,300 with a copy at each end (20,100 the copies and the adds,
      // 200 React's own check of the cards' keys as it renders them, in a development build), 400 now (the Set of
      // the cards risen, built once at the batch's render, and React's check). The bound leaves room for a second
      // render
      it('take the ends of one batch of cards in work linear in the cards, not in their square', () => {
        const count = 200;
        const many = Array.from({ length: count }, (_, index) => ({ ...defaultPrompts[0], id: `p-${String(index)}`, title: `Prompt ${String(index)}` }));
        // The sort read stays unanswered: the batch's render is the only one after the first
        getSettings.mockReturnValue(new Promise(() => undefined));
        render(<LibraryView {...defaultProps} prompts={many} searchWithDebounce={createMockSearchWithDebounce(many)} />);
        const items = screen.getAllByRole('listitem');
        expect(riseOf().every(className => className.includes('animate-list-rise'))).toBe(true);

        const cardKey = /^p-\d+$/;
        const realAdd = Set.prototype.add;
        let keysPut = 0;
        const add = vi.spyOn(Set.prototype, 'add').mockImplementation(function (this: Set<unknown>, value: unknown) {
          if (typeof value === 'string' && cardKey.test(value)) { keysPut += 1; }
          return realAdd.call(this, value);
        });
        try {
          // The count sees a Set's copy as well as its add
          new Set(['p-0']).add('p-1');
          expect(keysPut).toBe(2);
          keysPut = 0;
          // One batch: React renders once, after every end
          act(() => {
            for (const item of items) { fireEvent.animationEnd(item, { animationName: 'card-rise' }); }
          });
        } finally {
          add.mockRestore();
        }

        expect(riseOf().some(className => className.includes('animate-list-rise'))).toBe(false);
        expect(keysPut).toBeLessThanOrEqual(4 * count);
      });
    });

    it('explains an empty Pinned filter', () => {
      render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'pinned' }} />);

      expect(screen.getByRole('region', { name: /no pinned prompts/i })).toBeInTheDocument();
      expect(screen.getByText('No pinned prompts yet')).toBeInTheDocument();
    });

    it('explains an empty Most Used filter', () => {
      render(<LibraryView {...defaultProps} libraryFilter={{ kind: 'mostUsed' }} />);

      expect(screen.getByRole('region', { name: /no used prompts/i })).toBeInTheDocument();
      expect(screen.getByText('No prompts used yet')).toBeInTheDocument();
    });
  });

  describe('Sort', () => {
    it('sorts with the order saved in Settings, in its natural direction', async () => {
      getSettings.mockResolvedValue({ sortOrder: 'title', sortDirection: 'desc' });

      render(<LibraryView {...defaultProps} />);

      await waitFor(() => {
        expect(sortPrompts).toHaveBeenLastCalledWith(expect.any(Array), 'title', 'asc');
      });
    });

    it('follows a sort saved after it opened', async () => {
      render(<LibraryView {...defaultProps} />);
      await waitFor(() => { expect(getSettings).toHaveBeenCalled(); });

      act(() => {
        triggerChromeStorageChange({ settings: { newValue: { sortOrder: 'title', sortDirection: 'asc' } } });
      });

      await waitFor(() => {
        expect(sortPrompts).toHaveBeenLastCalledWith(expect.any(Array), 'title', 'asc');
      });
    });

    it('keeps a newer save when its first read of the settings answers late', async () => {
      let answerFirstRead: (settings: unknown) => void = () => undefined;
      getSettings.mockReturnValue(new Promise(resolve => { answerFirstRead = resolve; }));
      render(<LibraryView {...defaultProps} />);

      act(() => {
        triggerChromeStorageChange({ settings: { newValue: { sortOrder: 'title', sortDirection: 'asc' } } });
      });
      await act(async () => {
        answerFirstRead({ sortOrder: 'updatedAt', sortDirection: 'desc' });
        await Promise.resolve();
      });

      expect(sortPrompts).toHaveBeenLastCalledWith(expect.any(Array), 'title', 'asc');
    });
  });

  // My-Prompt-Manager-ojz.17: after the Welcome's exit with Packs, one Enter copies the first Prompt
  describe('the keyboard to the first Prompt, asked once', () => {
    const listed: Prompt[] = [
      { id: 'first', title: 'First', content: 'First content', category: 'Work', createdAt: 2, updatedAt: 2 },
      { id: 'second', title: 'Second', content: 'Second content', category: 'Work', createdAt: 1, updatedAt: 1 }
    ];
    const props = { ...defaultProps, prompts: listed, searchWithDebounce: createMockSearchWithDebounce(listed) };
    const firstCopy = (): HTMLElement => screen.getByRole('button', { name: 'Copy content of First to clipboard' });

    it('with the keyboard nowhere, gives it to the first card\'s Copy, then says it is done', () => {
      const onFirstPromptFocused = vi.fn();

      render(<LibraryView {...props} focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

      expect(firstCopy()).toHaveFocus();
      expect(onFirstPromptFocused).toHaveBeenCalledTimes(1);
    });

    it('leaves the keyboard where the user put it, and is done all the same', () => {
      const onFirstPromptFocused = vi.fn();
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      elsewhere.focus();

      try {
        render(<LibraryView {...props} focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

        expect(elsewhere).toHaveFocus();
        expect(onFirstPromptFocused).toHaveBeenCalledTimes(1);
      } finally {
        elsewhere.remove();
      }
    });

    it('waits while the Library loads, then gives it to the first card listed', () => {
      const onFirstPromptFocused = vi.fn();
      const { rerender } = render(<LibraryView {...props} loading focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

      expect(onFirstPromptFocused).not.toHaveBeenCalled();
      expect(document.body).toHaveFocus();

      rerender(<LibraryView {...props} loading={false} focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

      expect(firstCopy()).toHaveFocus();
      expect(onFirstPromptFocused).toHaveBeenCalledTimes(1);
    });

    it('moves nothing when not asked', () => {
      render(<LibraryView {...props} />);

      expect(document.body).toHaveFocus();
    });

    // CodeRabbit on PR #610 (src/App.tsx:568): no card to list, every Prompt deleted from another
    // surface before Try again read the Library
    describe('with no Prompt to list', () => {
      const emptied = { ...defaultProps, prompts: [], searchWithDebounce: createMockSearchWithDebounce([]) };
      const writeFirst = (): HTMLElement => screen.getByRole('button', { name: /write your first prompt/i });

      it('with the keyboard nowhere, gives it to the main action of the empty Library, then says it is done', () => {
        const onFirstPromptFocused = vi.fn();

        render(<LibraryView {...emptied} focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

        expect(writeFirst()).toHaveFocus();
        expect(onFirstPromptFocused).toHaveBeenCalledTimes(1);
      });

      it('leaves the keyboard where the user put it, and is done all the same', () => {
        const onFirstPromptFocused = vi.fn();
        const elsewhere = document.createElement('button');
        document.body.append(elsewhere);
        elsewhere.focus();

        try {
          render(<LibraryView {...emptied} focusFirstPrompt onFirstPromptFocused={onFirstPromptFocused} />);

          expect(elsewhere).toHaveFocus();
          expect(onFirstPromptFocused).toHaveBeenCalledTimes(1);
        } finally {
          elsewhere.remove();
        }
      });
    });
  });
});
