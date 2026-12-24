/**
 * The keyboard as the Categories show after a Backup restored into an empty Library (My-Prompt-Manager-4qxy).
 * App reads the Categories again as it leaves Settings, which may have restored some, and shows Categories at
 * once: their first commit draws the empty Categories the App still holds, and the read then lands with the
 * Categories restored. "Add category" took the keyboard there from the tab the user had just pressed, as if
 * the first Category of the user had taken "Create a category" or a starter away with the keyboard. It takes
 * it only from what leaves with the empty Categories (CategoryManager): here, the tab keeps it.
 *
 * Each commit is read from the press of the tab (`keyboardAtCommits`), and once the passive effects of the
 * read's commit have run. StorageManager is the real one over the test storage.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import App from '../../App';
import { buildPrompt } from '../../test/builders';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { type Category, DEFAULT_CATEGORY } from '../../types';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const BACKUP = JSON.stringify({
  version: '1.0',
  prompts: [buildPrompt({ id: 'in-work', title: 'Draft email', content: 'Draft an email', category: 'Work' })],
  categories: [uncategorized, { id: 'work', name: 'Work', color: '#DB2777' }, { id: 'other', name: 'Other', color: '#10B981' }]
});

const backupFile = (contents: string): File => {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents), configurable: true });
  return file;
};

type User = ReturnType<typeof userEvent.setup>;

/** Settings, the Backup restored from Import: resolves once "Backup imported" shows, or, with `closeFirst`, once Escape has closed it */
const restoreFromSettings = async (user: User, { closeFirst }: { closeFirst: boolean }): Promise<void> => {
  await user.click(await screen.findByRole('tab', { name: 'Settings' }));
  // Read: Settings' groups show once the settings are read
  await screen.findByRole('radiogroup', { name: 'Open in' });
  const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(fileInput).not.toBeNull();
  await user.upload(fileInput as HTMLInputElement, backupFile(BACKUP));
  const notification = await screen.findByTestId('toast');
  expect(notification).toHaveTextContent('Backup imported');
  await waitFor(async () => {
    expect(((await chrome.storage.local.get('categories')).categories as Category[]).map(category => category.name)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
  });
  if (closeFirst) {
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(screen.queryByTestId('toast')).not.toBeInTheDocument(); });
  }
};

describe('App: the Categories tab after a Backup restored into an empty Library (My-Prompt-Manager-4qxy)', () => {
  beforeEach(async () => {
    window.location.search = '';
    await chrome.storage.local.set({ prompts: [], categories: [uncategorized] });
  });

  it.each([
    ['clicked', false],
    ['clicked', true],
    ['pressed with Enter', false],
    ['pressed with Enter', true]
  ] as const)('the tab %s (the Notification closed by Escape first: %s) keeps the keyboard as the restored Categories show', async (press, closeFirst) => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<App />));
    await screen.findByRole('heading', { name: /my prompt manager/i });
    await restoreFromSettings(user, { closeFirst });
    const tab = screen.getByRole('tab', { name: 'Categories' });

    keyboard.start();
    if (press === 'clicked') {
      await user.click(tab);
    } else {
      act(() => { tab.focus(); });
      await user.keyboard('{Enter}');
    }

    const list = await screen.findByRole('region', { name: 'Your Categories' });
    expect(within(list).getAllByTestId('category-row').map(row => row.dataset.categoryName)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
    // The passive effects of the commit that drew them have run, the one that gives "Add category" the
    // keyboard after the first Category of the user among them
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(tab).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Add category' })).not.toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });
});
