/**
 * Two stored Categories that share an id, which only a hand edit, or a Backup restored before
 * My-Prompt-Manager-szi4, leaves, with storage full (review round 2 of My-Prompt-Manager-3dh7). The read of
 * the Categories gives one a new id, and Chrome refuses that write at QUOTA_BYTES. When the read then
 * returned the Categories as stored, the screen got two Categories with one id: the Categories Section
 * re-rendered without end ("Too many re-renders"), the popup showed its error screen, whose Reset Data empties
 * the Library, and the side panel went blank. The read is now refused, as before the repair, and the Library
 * shows Error Loading Data, whose Try again reads again.
 *
 * StorageManager is the real one over the test storage.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { buildPrompt } from '../../test/builders';
import { refuseGrowthOf } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY } from '../../types';
import ErrorBoundary from '../ErrorBoundary';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
// Work's entry copied by hand and renamed, its id kept
const other: Category = { id: 'work', name: 'Other', color: '#10B981' };

describe('App: two Categories that share an id, with storage full (My-Prompt-Manager-3dh7)', () => {
  it.each([
    { surface: 'popup', app: <ErrorBoundary><App /></ErrorBoundary> },
    { surface: 'side panel', app: <App context="sidepanel" /> }
  ])('in the $surface: Error Loading Data, as before the repair, never the error screen', async ({ app }) => {
    window.location.search = '';
    await chrome.storage.local.set({
      categories: [uncategorized, work, other],
      prompts: [buildPrompt({ id: 'in-work', title: 'Draft email', category: 'Work' }), buildPrompt({ id: 'in-other', title: 'Summarize', category: 'Other' })]
    });
    refuseGrowthOf('categories');
    // The read that fails is logged
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(app);

    expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Something went wrong' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset Data' })).not.toBeInTheDocument();
    expect((await chrome.storage.local.get('categories')).categories).toEqual([uncategorized, work, other]);
  });
});
