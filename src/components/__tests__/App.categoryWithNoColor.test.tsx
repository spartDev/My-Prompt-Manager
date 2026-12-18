/**
 * A Category stored with no color, edited in its Category sheet (My-Prompt-Manager-pvb5). It is drawn grey, so
 * the sheet opens with no preset chosen, and a Save with no swatch picked stores it with no color still: the
 * grey is drawn, never written. A swatch picked is stored, Ocean Blue included, which the sheet used to show
 * chosen and could not store. StorageManager is the real one over the test storage, read back after each Save.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import App from '../../App';
import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY } from '../../types';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const notes: Category = { id: 'notes', name: 'Notes' };

type User = ReturnType<typeof userEvent.setup>;

const storedNotes = async (): Promise<Category | undefined> =>
  ((await chrome.storage.local.get('categories')).categories as Category[]).find(category => category.id === 'notes');

/** The App on Categories, the sheet of Notes open */
const openNotesSheet = async (user: User): Promise<HTMLElement> => {
  render(<App />);
  await screen.findByRole('heading', { name: /my prompt manager/i });
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Notes' }));
  return screen.getByRole('dialog', { name: 'Edit category' });
};

describe('App: the Category sheet of a Category with no color (My-Prompt-Manager-pvb5)', () => {
  beforeEach(async () => {
    window.location.search = '';
    await chrome.storage.local.set({
      prompts: [buildPrompt({ id: 'p1', title: 'Meeting notes', content: 'Summarize the meeting', category: 'Notes' })],
      categories: [uncategorized, notes]
    });
  });

  it('opens with no preset chosen and a grey preview, and a Save with no swatch picked stores it with no color', async () => {
    const user = userEvent.setup();
    const sheet = await openNotesSheet(user);

    expect(within(sheet).queryAllByRole('button', { pressed: true })).toEqual([]);
    expect(within(sheet).getByTestId('category-sheet-preview').style.backgroundColor).toBe('var(--text-color-tertiary)');

    const name = within(sheet).getByRole('textbox', { name: 'Category name' });
    await user.clear(name);
    await user.type(name, 'Journal');
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));

    await waitFor(async () => { expect((await storedNotes())?.name).toBe('Journal'); });
    expect(await storedNotes()).toStrictEqual({ id: 'notes', name: 'Journal' });
  });

  it('stores the swatch picked, Ocean Blue included', async () => {
    const user = userEvent.setup();
    const sheet = await openNotesSheet(user);

    await user.click(within(sheet).getByRole('button', { name: 'Ocean Blue' }));
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));

    await waitFor(async () => { expect(await storedNotes()).toStrictEqual({ id: 'notes', name: 'Notes', color: '#2563EB' }); });
  });
});
