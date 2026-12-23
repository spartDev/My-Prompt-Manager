/**
 * Two cards that share a stored id, as while storage refuses the read's new one (My-Prompt-Manager-3dh7), listed
 * in another order than the stored one: the later stored, edited last, listed first. Each card has a key of its
 * own (listKeys, My-Prompt-Manager-ejjq), ranked in the Library's stored order: when the read gives the later
 * stored its new id, the first stored keeps both its id and its key, so its card stays the element it was. Ranked
 * in the order listed, the first listed kept the plain id as its key: once the split landed, that key named the
 * other Prompt, whose card took over the element, and the keyboard on Standup notes' Edit was then on Weekly
 * report's (review round 2 of My-Prompt-Manager-ejjq).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ALL_PROMPTS } from '../../services/libraryFilter';
import type { Category, Prompt } from '../../types';
import type { UseSearchWithDebounceReturn } from '../../types/hooks';
import LibraryView from '../LibraryView';

const { getSettings, sortPrompts } = vi.hoisted(() => ({
  getSettings: vi.fn(),
  // The Prompts listed in the order given
  sortPrompts: vi.fn((prompts: unknown[]) => prompts)
}));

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

const categories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#DB2777' }
];

const card = (id: string, title: string, updatedAt: number): Prompt => ({
  id,
  title,
  content: `${title} text`,
  category: 'Work',
  createdAt: 1_700_000_000_000,
  updatedAt,
  usageCount: 0,
  lastUsedAt: 1_700_000_000_000
});

/** LibraryView over `stored`, the Library in its stored order, listing `listed`, the same Prompts in another order */
const props = (stored: Prompt[], listed: Prompt[]) => ({
  prompts: stored,
  categories,
  searchWithDebounce: {
    query: '',
    debouncedQuery: '',
    filteredPrompts: listed,
    highlightedResults: [],
    isSearching: false,
    setQuery: vi.fn(),
    clearSearch: vi.fn()
  } satisfies UseSearchWithDebounceReturn,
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
});

const itemOf = (title: string): Element | null => screen.getByRole('button', { name: `Edit ${title}` }).closest('[role="listitem"]');

describe('LibraryView: two cards that share an id, keyed in the stored order (My-Prompt-Manager-ejjq)', () => {
  it('the later stored listed first, the keyboard on its Edit: once it takes a new id, the first stored keeps its card, and the keyboard is never on another Prompt\'s', () => {
    getSettings.mockResolvedValue({ sortOrder: 'updatedAt' });
    const weekly = card('x', 'Weekly report', 1_700_000_100_000);
    const standup = card('x', 'Standup notes', 1_700_000_150_000);
    const { rerender } = render(<LibraryView {...props([weekly, standup], [standup, weekly])} />);
    screen.getByRole('button', { name: 'Edit Standup notes' }).focus();
    const weeklyItem = itemOf('Weekly report');
    const standupItem = itemOf('Standup notes');

    // The read gives Standup notes, the later stored, an id of its own; Weekly report keeps x. Read again, new objects
    const weeklyRead = card('x', 'Weekly report', 1_700_000_100_000);
    const standupRead = card('y-new', 'Standup notes', 1_700_000_150_000);
    rerender(<LibraryView {...props([weeklyRead, standupRead], [standupRead, weeklyRead])} />);

    expect(itemOf('Weekly report')).toBe(weeklyItem);
    expect(itemOf('Weekly report')).not.toBe(standupItem);
    expect(document.activeElement?.getAttribute('aria-label')).not.toBe('Edit Weekly report');
  });

  it('twins that keep their shared id: one card each, both listed', () => {
    getSettings.mockResolvedValue({ sortOrder: 'updatedAt' });
    const weekly = card('x', 'Weekly report', 1_700_000_100_000);
    const standup = card('x', 'Standup notes', 1_700_000_150_000);

    render(<LibraryView {...props([weekly, standup], [standup, weekly])} />);

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Edit / }).map(button => button.getAttribute('aria-label'))).toEqual([
      'Edit Standup notes',
      'Edit Weekly report'
    ]);
  });
});
