/**
 * The restore Notification counts what the Library gained or replaced (My-Prompt-Manager-3dh7). Two Prompts
 * of one Backup with one id, or with ids that differ only by a lone surrogate, which Chrome stores alike,
 * are one Prompt to the restore: the second replaces the first (My-Prompt-Manager-86zn). The Notification
 * counted both, "2 prompts", while the Library gained one.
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

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };

const backupFile = (prompts: readonly Prompt[]): File => {
  const contents = JSON.stringify({ version: '1.0', prompts, categories: [uncategorized] });
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents), configurable: true });
  return file;
};

/** Restores the Backup from Settings' Import and resolves to what its Notification, `said`, says */
const restore = async (prompts: readonly Prompt[], said = 'Backup imported'): Promise<unknown[]> => {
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

  await userEvent.upload(fileInput as HTMLInputElement, backupFile(prompts));
  // A failure shows once Import's busy state ends, no sooner than RETRY_FAILURE_HOLD_MS from the file chosen
  await waitFor(() => {
    expect(showToast).toHaveBeenCalledWith(said, expect.anything(), expect.anything());
  }, { timeout: 3_000 });
  return showToast.mock.calls.find(([message]) => message === said) ?? [];
};

const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

const first = buildPrompt({ id: 'twice', title: 'First', content: 'First content' });
const second = buildPrompt({ id: 'twice', title: 'Second', content: 'Second content' });
const other = buildPrompt({ id: 'other', title: 'Other', content: 'Other content' });

describe('SettingsView: the restore Notification counts the Prompts the Library gained or replaced (My-Prompt-Manager-3dh7)', () => {
  it('two Prompts of a Backup with one id, into an empty Library: 1 prompt, the one the Library gained', async () => {
    const said = await restore([first, second]);

    expect(said).toEqual(['Backup imported', 'success', { sub: '1 prompt and 1 category' }]);
    expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([{ id: 'twice', title: 'Second' }]);
  });

  it('two Prompts of a Backup whose ids differ only by a lone surrogate, over the Library: 1 prompt, the one it replaced', async () => {
    await chrome.storage.local.set({
      categories: [uncategorized],
      prompts: [buildPrompt({ id: 'twice-\uFFFD', title: 'As stored', content: 'As stored' })]
    });

    const said = await restore([{ ...first, id: 'twice-\uD800' }, other, { ...second, id: 'twice-\uDBFF' }]);

    expect(said).toEqual(['Backup imported', 'success', { sub: '2 prompts and 1 category' }]);
    expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([
      { id: 'twice-\uFFFD', title: 'Second' },
      { id: 'other', title: 'Other' }
    ]);
  });

  it('Prompts with ids of their own: each counts', async () => {
    const said = await restore([first, other]);

    expect(said).toEqual(['Backup imported', 'success', { sub: '2 prompts and 1 category' }]);
  });

  // The restore that stops says how many of the Backup's Prompts it imported: both counted the same way, a
  // Prompt to each id as Chrome stores it, so two of one id are one of the total too, where the total
  // counted both: "1 of 3"
  it('stopped by a write that fails, after two Prompts whose ids differ only by a lone surrogate: 1 of 2 prompts imported, the total counting them once', async () => {
    const set = vi.mocked(chrome.storage.local.set);
    const stored = set.getMockImplementation();
    expect(stored).toBeDefined();
    set.mockImplementation((async (items: Record<string, unknown>) => {
      if (Array.isArray(items.prompts) && items.prompts.some((prompt: Prompt) => prompt.title === 'Other')) {
        throw new Error('The disk is unavailable');
      }
      await (stored as (items: Record<string, unknown>) => Promise<void>)(items);
    }) as never);

    const said = await restore([{ ...first, id: 'twice-\uD800' }, { ...second, id: 'twice-\uDBFF' }, other], 'Import stopped');

    expect(said).toEqual(['Import stopped', 'error', { sub: '1 of 2 prompts were imported. See Your data.' }]);
    expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([{ id: 'twice-\uFFFD', title: 'Second' }]);
  });
});
