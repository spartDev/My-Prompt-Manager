/**
 * Two stored Categories that share an id, which only a hand edit, or a Backup restored before
 * My-Prompt-Manager-szi4, leaves, with storage full. The read of the Categories gives one a new id, and Chrome
 * refuses that write at QUOTA_BYTES. The read was then refused, and Error Loading Data took the Library's place,
 * with nothing to do there but read again: no Prompt could be deleted to free room. It now returns the Categories
 * as that write would leave them, stored or not (My-Prompt-Manager-c5p0), so the Library shows and the
 * Categories Section lists both, each under the id the repair stores, where two Categories under one id made it render again without end ("Too many
 * re-renders": the popup's error screen, whose Reset Data empties the Library, and a blank side panel, review
 * round 2 of My-Prompt-Manager-3dh7).
 *
 * StorageManager is the real one over the test storage.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import App from '../../App';
import { buildPrompt } from '../../test/builders';
import { refuseGrowthOf } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import ErrorBoundary from '../ErrorBoundary';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
// Work's entry copied by hand and renamed, its id kept
const other: Category = { id: 'work', name: 'Other', color: '#10B981' };

describe('App: two Categories that share an id, with storage full (My-Prompt-Manager-c5p0)', () => {
  it.each([
    { surface: 'popup', app: <ErrorBoundary><App /></ErrorBoundary> },
    { surface: 'side panel', app: <App context="sidepanel" /> }
  ])('in the $surface: the Library shows, each Category filtering its own Prompt, and the Categories Section lists both', async ({ app }) => {
    window.location.search = '';
    await chrome.storage.local.set({
      categories: [uncategorized, work, other],
      prompts: [buildPrompt({ id: 'in-work', title: 'Draft email', category: 'Work' }), buildPrompt({ id: 'in-other', title: 'Summarize', category: 'Other' })]
    });
    refuseGrowthOf('categories');
    const user = userEvent.setup();

    render(app);

    expect(await screen.findByText('2 prompts')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Error Loading Data' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('radio', { name: 'Other' }));
    expect(screen.getByRole('article', { name: 'Summarize' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Draft email' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Categories' }));

    expect(screen.getAllByTestId('category-row').map(row => row.dataset.categoryName)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
    expect(screen.queryByRole('heading', { name: 'Something went wrong' })).not.toBeInTheDocument();
    expect((await chrome.storage.local.get('categories')).categories).toEqual([uncategorized, work, other]);
  });

  // Review round 1: the id the screen had was a new one at each read, which the repair never stored, so the
  // second Category could not be changed, however often it was tried, until the popup was opened again
  it('room freed since: Delete on the second Category deletes it alone, at the first try, with no other read', async () => {
    window.location.search = '';
    await chrome.storage.local.set({
      categories: [uncategorized, work, other],
      prompts: [buildPrompt({ id: 'in-work', title: 'Draft email', category: 'Work' }), buildPrompt({ id: 'in-other', title: 'Summarize', category: 'Other' })]
    });
    const giveRoomBack = refuseGrowthOf('categories');
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('2 prompts');
    await user.click(screen.getByRole('tab', { name: 'Categories' }));
    giveRoomBack();

    await user.click(screen.getByRole('button', { name: 'Edit category Other' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByTestId('toast')).toHaveTextContent('Category deleted');
    await waitFor(() => { expect(screen.getAllByTestId('category-row').map(row => row.dataset.categoryName)).toEqual([DEFAULT_CATEGORY, 'Work']); });
    const { categories, prompts } = await chrome.storage.local.get(['categories', 'prompts']);
    expect(categories).toEqual([uncategorized, work]);
    expect((prompts as Prompt[]).map(prompt => prompt.category)).toEqual(['Work', DEFAULT_CATEGORY]);
  });
});
