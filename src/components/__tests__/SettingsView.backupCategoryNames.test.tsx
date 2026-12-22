/**
 * A Backup taken before the read merged two Categories of the very same name (My-Prompt-Manager-3dh7), restored
 * from Settings' Import over the Library the read merged. The Backup still holds both: Work, pink, and the later
 * Work, green, which the read dropped. importCategory finds a Category of the Backup by its id, else by its
 * name: the later Work, whose id is no longer stored, met the kept one by name and gave it its color, so the
 * restore undid the merge's choice, and the Notification counted 3 categories where the Library holds 2. The
 * restore now drops the later one first, as the read does (categoriesToRestore).
 *
 * StorageManager is the real one over the test storage.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ThemeProvider } from '../../contexts/ThemeContext';
import { StorageManager } from '../../services/storage';
import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import SettingsView from '../SettingsView';

const PINK = '#DB2777';
const GREEN = '#10B981';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: PINK };
const workAgain: Category = { id: 'work-again', name: 'Work', color: GREEN };
const prompts: Prompt[] = [buildPrompt({ id: 'in-work', title: 'Draft email', content: 'Draft an email', category: 'Work' })];

const backupFile = (contents: string): File => {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents), configurable: true });
  return file;
};

const storedCategories = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];

describe('SettingsView: a Backup with two Categories of one name, restored over the Library the read merged (My-Prompt-Manager-3dh7)', () => {
  it('the first stays, with its color, and the Notification counts the 2 categories the Library holds', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, work, workAgain], prompts });
    // The read merges the later Work into the first
    await StorageManager.getInstance().getCategories();
    expect(await storedCategories()).toEqual([uncategorized, work]);

    const showToast = vi.fn();
    render(
      <ThemeProvider>
        <SettingsView showToast={showToast} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
      </ThemeProvider>
    );
    await screen.findByRole('radiogroup', { name: 'Open in' });
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();

    // The Backup taken before the update, which holds both
    await userEvent.upload(fileInput as HTMLInputElement, backupFile(JSON.stringify({ version: '1.0', prompts, categories: [uncategorized, work, workAgain] })));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Backup imported', 'success', { sub: '1 prompt and 2 categories' });
    });

    expect(await storedCategories()).toEqual([uncategorized, work]);
    expect(((await chrome.storage.local.get('prompts')).prompts as Prompt[]).map(({ id, category }) => ({ id, category }))).toEqual([
      { id: 'in-work', category: 'Work' }
    ]);
  });
});
