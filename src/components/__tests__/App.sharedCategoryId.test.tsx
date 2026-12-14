/**
 * Two Categories that carry the same id, which only a hand edit of the storage leaves (importCategory matches
 * a Backup's Category by its id). The read of the Categories gives the second an id of its own
 * (My-Prompt-Manager-szi4), so the Categories Section shows both, where it stopped on "Too many re-renders";
 * deleting the first takes it alone off the screen, as off the storage, and its Undo puts it back beside the
 * other, where it was refused, the other holding its id. The keyboard follows each row, not the other one.
 *
 * StorageManager is the real one over the test storage.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import App from '../../App';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
// Work's entry copied by hand and renamed: it kept Work's id
const other: Category = { id: 'work', name: 'Other', color: '#10B981' };

const prompt = (id: string, title: string, category: string): Prompt => ({
  id,
  title,
  content: `Content of ${title}`,
  category,
  createdAt: 1,
  updatedAt: 1,
  usageCount: 0,
  lastUsedAt: 1
});

/** The names of the Categories the screen lists, in their order */
const onScreen = (): string[] => screen.getAllByTestId('category-row').map(row => row.dataset.categoryName ?? '');

/** The names of the stored Categories, in their order */
const stored = async (): Promise<string[]> =>
  ((await chrome.storage.local.get('categories')).categories as Category[]).map(category => category.name);

const categoryOf = async (id: string): Promise<string | undefined> =>
  ((await chrome.storage.local.get('prompts')).prompts as Prompt[]).find(p => p.id === id)?.category;

describe('App: two Categories that share an id (My-Prompt-Manager-szi4)', () => {
  beforeEach(async () => {
    window.location.search = '';
    await chrome.storage.local.set({
      categories: [uncategorized, work, other],
      prompts: [prompt('in-work', 'Draft email', 'Work'), prompt('in-other', 'Summarize', 'Other')]
    });
  });

  it('deleting the first leaves the other on screen, as in storage, and Undo puts it back beside it with its Prompt', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('heading', { name: /my prompt manager/i });
    await user.click(await screen.findByRole('tab', { name: 'Categories' }));
    await screen.findByRole('button', { name: 'Edit category Other' });
    expect(onScreen()).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);

    await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent('Category deleted');

    // The storage deleted Work alone: Other is still stored, and still on screen, its row taking the
    // keyboard from Work's
    expect(await stored()).toEqual([DEFAULT_CATEGORY, 'Other']);
    expect(onScreen()).toEqual([DEFAULT_CATEGORY, 'Other']);
    expect(await categoryOf('in-work')).toBe(DEFAULT_CATEGORY);
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit category Other' })).toHaveFocus(); });

    // Undo from the keyboard: the keyboard lands on Work's row, not on Other's
    const undo = within(notification).getByRole('button', { name: 'Undo' });
    act(() => { undo.focus(); });
    await user.keyboard('{Enter}');

    await waitFor(() => { expect(onScreen()).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']); });
    expect(await stored()).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
    expect(await categoryOf('in-work')).toBe('Work');
    expect(await categoryOf('in-other')).toBe('Other');
    expect(screen.queryByText("Couldn't restore Category")).not.toBeInTheDocument();
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit category Work' })).toHaveFocus(); });
  });
});
