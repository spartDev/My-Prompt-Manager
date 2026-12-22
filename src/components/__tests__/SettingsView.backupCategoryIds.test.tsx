/**
 * A Backup that holds two Categories with one id, restored from Settings' Import (My-Prompt-Manager-86zn).
 * A Backup taken before the read gave each Category an id of its own (My-Prompt-Manager-szi4) can hold them:
 * Other, Work's entry copied by hand and renamed, kept Work's id. importCategory matches a Category by its id,
 * so Other took Work's place: over the Library, Work took Other's color; into an empty Library, Work was
 * renamed Other, then made again by its Prompt, with no color, after Other. The restore now gives Other an id
 * of its own first, as the read does, and both keep their names, colors and order.
 *
 * StorageManager is the real one over the test storage.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ThemeProvider } from '../../contexts/ThemeContext';
import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import SettingsView from '../SettingsView';

const PINK = '#DB2777';
const GREEN = '#10B981';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: PINK };
const other: Category = { id: 'work', name: 'Other', color: GREEN };
const prompts: Prompt[] = [
  buildPrompt({ id: 'in-work', title: 'Draft email', content: 'Draft an email', category: 'Work' }),
  buildPrompt({ id: 'in-other', title: 'Summarize', content: 'Summarize this', category: 'Other' })
];
/** The Backup, as Export wrote it from a store that held Work and Other with one id */
const BACKUP = JSON.stringify({ version: '1.0', prompts, categories: [uncategorized, work, other] });

const backupFile = (contents: string): File => {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents), configurable: true });
  return file;
};

/** Opens Settings. Returns `restore(nth)`, which restores the Backup from Import, the nth time here, and waits until it says so */
const openSettings = async (): Promise<(times: number) => Promise<void>> => {
  const showToast = vi.fn();
  render(
    <ThemeProvider>
      <SettingsView showToast={showToast} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
    </ThemeProvider>
  );
  // Read: Settings' header shows from its first render, its groups once the settings are read (My-Prompt-Manager-dmoc)
  await screen.findByRole('radiogroup', { name: 'Open in' });
  const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(fileInput).not.toBeNull();

  return async (times: number) => {
    await userEvent.upload(fileInput as HTMLInputElement, backupFile(BACKUP));
    await waitFor(() => {
      expect(showToast).toHaveBeenNthCalledWith(times, 'Backup imported', 'success', { sub: '2 prompts and 3 categories' });
    });
  };
};

const restoreTheBackup = async (): Promise<void> => {
  await (await openSettings())(1);
};

const storedCategories = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];

const expectBothCategories = async (): Promise<void> => {
  const categories = await storedCategories();
  expect(categories.map(({ name, color }) => ({ name, color }))).toEqual([
    { name: DEFAULT_CATEGORY, color: undefined },
    { name: 'Work', color: PINK },
    { name: 'Other', color: GREEN }
  ]);
  expect(categories[1].id).toBe('work');
  expect(new Set(categories.map(category => category.id)).size).toBe(3);
  const stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
  expect(new Map(stored.map(prompt => [prompt.id, prompt.category]))).toEqual(new Map([['in-work', 'Work'], ['in-other', 'Other']]));
};

describe('SettingsView: a Backup with two Categories of one id, restored (My-Prompt-Manager-86zn)', () => {
  it('over the Library it was taken from: both keep their names, colors and order', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, work, other], prompts });

    await restoreTheBackup();

    await expectBothCategories();
  });

  it('into an empty Library: both keep their names, colors and order, and no Category is made again', async () => {
    await restoreTheBackup();

    await expectBothCategories();
  });

  it('restored again: the Library stays as the first restore left it, every id included', async () => {
    const restore = await openSettings();
    await restore(1);
    const first = await storedCategories();

    await restore(2);

    expect(await storedCategories()).toEqual(first);
    await expectBothCategories();
  });
});
