/**
 * Deleting a Category with storage full (My-Prompt-Manager-omo9). Its Prompts take the name of the default
 * Category, longer than a short one, so Chrome can refuse the deletion at QUOTA_BYTES. The Notification said
 * "Couldn't delete Category" and the Category's name alone, as for any failure; it now says that storage is full.
 *
 * StorageManager is the real one over the test storage, full (leaveRoom).
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { buildPrompt } from '../../test/builders';
import { leaveRoom } from '../../test/helpers/full-storage';
import { DEFAULT_CATEGORY } from '../../types';

const seed = async (): Promise<Record<string, unknown>> => {
  window.location.search = '';
  await chrome.storage.local.set({
    categories: [{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'job', name: 'Job', color: '#DB2777' }],
    // 10 bytes more each in Uncategorized, for the 44 the Category frees with its comma
    prompts: Array.from({ length: 8 }, (_, i) => buildPrompt({ id: `job-${String(i)}`, title: `Job ${String(i)}`, category: 'Job' }))
  });
  return chrome.storage.local.get(['categories', 'prompts']);
};

const deleteJob = async (): Promise<void> => {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('8 prompts');
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Job' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
};

describe('App: a Category deletion refused', () => {
  it('for lack of room says that storage is full, the sheet of the Category still open, nothing changed', async () => {
    const before = await seed();
    await leaveRoom(0);

    await deleteJob();

    const notification = await screen.findByTestId('toast');
    expect(within(notification).getByTestId('toast-message')).toHaveTextContent(/^Couldn't delete Category$/);
    expect(within(notification).getByTestId('toast-sub')).toHaveTextContent(/^Storage is full$/);
    expect(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('textbox')).toHaveValue('Job');
    expect(await chrome.storage.local.get(['categories', 'prompts'])).toEqual(before);
  });

  it('for another reason names the Category, as before', async () => {
    const before = await seed();
    const set = vi.mocked(chrome.storage.local.set);
    const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
    set.mockImplementation((async (items: Record<string, unknown>) => {
      if ('categories' in items) {
        throw new Error('IO error: the disk is gone');
      }
      await write(items);
    }) as never);

    await deleteJob();

    expect(within(await screen.findByTestId('toast')).getByTestId('toast-sub')).toHaveTextContent(/^Job$/);
    expect(await chrome.storage.local.get(['categories', 'prompts'])).toEqual(before);
  });
});
